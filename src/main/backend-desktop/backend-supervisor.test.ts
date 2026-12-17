import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = await vi.hoisted(async () => {
  const { EventEmitter: NodeEventEmitter } = await import('node:events')
  const children: FakeChild[] = []
  const ipcHandlers = new Map<string, (...args: unknown[]) => unknown>()
  const ipcListeners = new Map<string, Set<(...args: unknown[]) => void>>()
  const appEmitter = new NodeEventEmitter()
  const breadcrumbs: { name: string; data: unknown }[] = []

  class FakeChild extends NodeEventEmitter {
    pid = 1000 + children.length
    killed = false
    posted: { message: unknown; ports: unknown[] }[] = []
    stderr = new NodeEventEmitter()
    postMessage = vi.fn((message: unknown, ports: unknown[] = []) => {
      this.posted.push({ message, ports })
    })
    kill = vi.fn(() => {
      if (this.killed) {
        return false
      }
      this.killed = true
      queueMicrotask(() => this.emit('exit', 1))
      return true
    })
  }

  class FakePort extends NodeEventEmitter {
    peer?: FakePort
    closed = false
    start(): void {}
    postMessage(message: unknown): void {
      if (this.closed) {
        throw new Error('Port closed')
      }
      queueMicrotask(() => {
        if (!this.peer || this.peer.closed) {
          return
        }
        this.peer.emit('message', { data: message })
      })
    }
    close(): void {
      if (this.closed) {
        return
      }
      this.closed = true
      this.emit('close')
      this.peer?.close()
    }
  }

  class FakeMessageChannelMain {
    port1 = new FakePort()
    port2 = new FakePort()
    constructor() {
      this.port1.peer = this.port2
      this.port2.peer = this.port1
    }
  }

  return {
    children,
    ipcHandlers,
    ipcListeners,
    appEmitter,
    breadcrumbs,
    FakeChild,
    FakeMessageChannelMain
  }
})

vi.mock('electron', () => ({
  app: Object.assign(state.appEmitter, {
    getVersion: () => '1.0.0',
    getPath: () => '/tmp/orca-test-userdata',
    getAppPath: () => '/tmp/orca-test-app',
    isPackaged: false
  }),
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
      state.ipcHandlers.set(channel, handler)
    }),
    removeHandler: vi.fn((channel: string) => {
      state.ipcHandlers.delete(channel)
    }),
    on: vi.fn((channel: string, listener: (...args: unknown[]) => void) => {
      let set = state.ipcListeners.get(channel)
      if (!set) {
        set = new Set()
        state.ipcListeners.set(channel, set)
      }
      set.add(listener)
    }),
    off: vi.fn((channel: string, listener: (...args: unknown[]) => void) => {
      state.ipcListeners.get(channel)?.delete(listener)
    })
  },
  MessageChannelMain: state.FakeMessageChannelMain,
  utilityProcess: {
    fork: vi.fn(() => {
      const child = new state.FakeChild()
      state.children.push(child)
      return child
    })
  },
  BrowserWindow: {
    fromWebContents: () => ({})
  }
}))

vi.mock('../crash-reporting/breadcrumbs/durable-crash-breadcrumb', () => ({
  recordDurableCrashBreadcrumb: vi.fn((name: string, data: unknown) => {
    state.breadcrumbs.push({ name, data })
  })
}))

vi.mock('./backend-bootstrap', () => ({
  capturedBootstrap: {
    protocol: 1,
    requiredCapabilities: ['usage'],
    services: ['usage'],
    build: '1.0.0',
    paths: { userData: '/tmp/orca-test-userdata' },
    appPath: '/tmp/orca-test-app',
    isPackaged: false
  },
  captureBackendBootstrap: vi.fn(),
  sendBackendBootstrap: vi.fn(
    (child: { postMessage: (msg: unknown, ports: unknown[]) => void }, port: unknown) => {
      child.postMessage({ type: 'bootstrap' }, [port])
    }
  )
}))

import { BackendSupervisor } from './backend-supervisor'
import type { UsageWorktreeSource } from '../usage/worktree-attribution/usage-worktree-metadata'
import {
  BACKEND_CONNECTION_CHANGED,
  BACKEND_PORT_REQUEST,
  BACKEND_STALL_REPORT,
  type BackendConnectionState
} from '../../shared/backend/backend-service-contract'
import { readDesktopCoreOwner } from '../../shared/backend/desktop-core-owner-switch'
import type { WebContents } from 'electron'

const emptyStore: UsageWorktreeSource = {
  getRepos: () => [],
  getAllWorktreeMeta: () => ({}),
  getRememberedWorktreeDisplayNames: () => new Map(),
  whenLoaded: () => Promise.resolve()
}

function isBootstrapPort(
  value: unknown
): value is EventEmitter & { postMessage(msg: unknown): void } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'on' in value &&
    typeof value.on === 'function' &&
    'postMessage' in value &&
    typeof value.postMessage === 'function'
  )
}

describe('BackendSupervisor crash detection without idle heartbeat', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    state.children.length = 0
    state.ipcHandlers.clear()
    state.ipcListeners.clear()
    state.breadcrumbs.length = 0
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('detects a backend crash via utilityProcess exit with zero idle heartbeat polling', async () => {
    const supervisor = new BackendSupervisor(emptyStore, { stallTimeoutMs: 5_000 })

    // Kick off backend via a control call and immediately resolve it from the backend port.
    const callPromise = supervisor.callControl('claudeUsage:getSummary', {})
    const child = state.children[0]
    expect(child).toBeDefined()

    const bootstrapPort = child.posted[0]?.ports[0]
    if (!isBootstrapPort(bootstrapPort)) {
      throw new Error('Expected bootstrap port to be transferred to backend child.')
    }
    bootstrapPort.on('message', (event: { data: { id?: string; method?: string } }) => {
      if (event.data?.id && event.data.method === 'claudeUsage:getSummary') {
        bootstrapPort.postMessage({
          id: event.data.id,
          ok: true,
          result: { ok: true },
          _meta: { runtimeId: 'inc-1' }
        })
      }
    })

    child.emit('message', {
      type: 'ready',
      protocol: 1,
      capabilities: ['usage'],
      incarnation: 'inc-1'
    })
    await expect(callPromise).resolves.toEqual({ ok: true })

    // While idle (before the 2-minute idle-stop), zero heartbeat messages are posted to the child.
    const postedBeforeIdle = child.postMessage.mock.calls.length
    await vi.advanceTimersByTimeAsync(60_000)
    expect(child.postMessage.mock.calls.length).toBe(postedBeforeIdle)
    expect(child.kill).not.toHaveBeenCalled()

    // Crash the child unexpectedly; exit event detects it immediately without any heartbeat.
    child.emit('exit', 137)
    expect(state.breadcrumbs).toContainEqual(
      expect.objectContaining({
        name: 'backend_process_exited',
        data: expect.objectContaining({ exitCode: 137, expected: false })
      })
    )

    await supervisor.stop()
  })

  it('kills a wedged backend when an in-flight control RPC fails the liveness probe', async () => {
    const supervisor = new BackendSupervisor(emptyStore, {
      stallTimeoutMs: 5_000,
      probeTimeoutMs: 1_000
    })

    const hangingCall = supervisor.callControl('claudeUsage:getSummary', {})
    const child = state.children[0]
    child.emit('message', {
      type: 'ready',
      protocol: 1,
      capabilities: ['usage'],
      incarnation: 'inc-2'
    })
    await Promise.resolve()

    await vi.advanceTimersByTimeAsync(5_999)
    expect(child.kill).not.toHaveBeenCalled()

    const rejection = expect(hangingCall).rejects.toThrow(/disconnected/i)
    await vi.advanceTimersByTimeAsync(1)
    expect(child.kill).toHaveBeenCalledTimes(1)
    await rejection

    await supervisor.stop()
  })
})

function serveUsage(child: (typeof state.children)[number], incarnation: string) {
  const port = child.posted[0]?.ports[0]
  if (!isBootstrapPort(port)) {
    throw new Error('Expected bootstrap port to be transferred to backend child.')
  }
  port.on('message', ({ data }: { data: { id?: string } }) => {
    if (data.id) {
      port.postMessage({
        id: data.id,
        ok: true,
        result: incarnation,
        _meta: { runtimeId: incarnation }
      })
    }
  })
  child.emit('message', { type: 'ready', protocol: 1, capabilities: ['usage'], incarnation })
  return port
}

describe('BackendSupervisor usage idle drain', () => {
  let supervisor: BackendSupervisor

  beforeEach(() => {
    vi.useFakeTimers()
    state.children.length = 0
    state.ipcHandlers.clear()
    state.breadcrumbs.length = 0
    supervisor = new BackendSupervisor(emptyStore, { role: 'usage', forceKillPid: () => {} })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.useRealTimers()
  })

  async function startIdleDrain() {
    const call = supervisor.callControl('claudeUsage:getSummary', {})
    const child = state.children[0]
    let controlClosed = false
    serveUsage(child, 'old').once('close', () => {
      controlClosed = true
    })
    await expect(call).resolves.toBe('old')
    await vi.advanceTimersByTimeAsync(120_000)
    expect(controlClosed).toBe(true)
    expect(child.kill).not.toHaveBeenCalled()
    return child
  }

  it('idle_graceful_exit releases the child as an expected exit without killing or restarting it', async () => {
    const child = await startIdleDrain()
    child.emit('exit', 0)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(child.kill).not.toHaveBeenCalled()
    expect(state.children).toHaveLength(1)
    expect(state.breadcrumbs).toContainEqual({
      name: 'backend_process_exited',
      data: { pid: child.pid, incarnation: 'old', exitCode: 0, expected: true }
    })
    expect(supervisor.getConnectionState().phase).toBe('stopped')
    await supervisor.stop()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('idle_timeout_escalation kills a wedged child only after the grace period and awaits exit', async () => {
    const child = await startIdleDrain()
    child.kill.mockImplementation(() => true)
    const stop = supervisor.stop()
    const settled = vi.fn()
    void stop.then(settled, settled)
    await vi.advanceTimersByTimeAsync(15_999)
    expect(child.kill).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(child.kill).toHaveBeenCalledTimes(1)
    expect(settled).not.toHaveBeenCalled()
    child.emit('exit', 1)
    await stop
    expect(state.breadcrumbs).toContainEqual({
      name: 'backend_process_exited',
      data: { pid: child.pid, incarnation: 'old', exitCode: 1, expected: true }
    })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('bounds the wait for a missing exit event and keeps the child fenced until it exits', async () => {
    const child = await startIdleDrain()
    child.kill.mockImplementation(() => true)
    const warn = vi.spyOn(console, 'warn').mockImplementationOnce(() => {})
    try {
      const demand = expect(supervisor.restart()).rejects.toThrow('exit could not be confirmed')
      await vi.advanceTimersByTimeAsync(17_000)
      await demand
      await expect(supervisor.restart()).rejects.toThrow('exit could not be confirmed')
      expect(state.children).toHaveLength(1)
      expect(vi.getTimerCount()).toBe(0)
      child.emit('exit', 1)
      const replacement = supervisor.restart()
      serveUsage(state.children[1], 'new')
      await replacement
      const stop = supervisor.stop()
      state.children[1].emit('exit', 0)
      await stop
    } finally {
      warn.mockRestore()
    }
  })

  it('demand_during_idle_drain shares one replacement across restart, control, and document requests', async () => {
    const oldChild = await startIdleDrain()
    const restart = supervisor.restart()
    const call = supervisor.callControl('claudeUsage:getSummary', {})
    const url = 'http://127.0.0.1:5173/index.html'
    vi.stubEnv('ELECTRON_RENDERER_URL', url)
    const frame = { url, postMessage: vi.fn() }
    const sender = Object.assign(new EventEmitter(), {
      id: 17,
      mainFrame: frame,
      getURL: () => url,
      getType: () => 'window',
      isDestroyed: () => false
    })
    const requestPort = state.ipcHandlers.get(BACKEND_PORT_REQUEST)
    if (!requestPort) {
      throw new Error('Expected backend port request handler.')
    }
    const token = '1487d126-d542-4284-b102-e36e4831344d'
    const document = requestPort({ sender, senderFrame: frame }, token, 'demand')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(state.children).toHaveLength(1)

    oldChild.emit('exit', 0)
    await vi.advanceTimersByTimeAsync(0)
    expect(state.children).toHaveLength(2)
    const replacement = state.children[1]
    serveUsage(replacement, 'new')
    await expect(restart).resolves.toBeUndefined()
    await expect(call).resolves.toBe('new')
    await expect(document).resolves.toBe(token)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(oldChild.kill).not.toHaveBeenCalled()
    expect(replacement.kill).not.toHaveBeenCalled()
    expect(supervisor.getConnectionState().incarnation).toBe('new')
    const stop = supervisor.stop()
    replacement.emit('exit', 0)
    await stop
  })

  it('app_stop_during_idle_drain waits for that child and prevents queued demand from spawning', async () => {
    const child = await startIdleDrain()
    const demand = expect(supervisor.restart()).rejects.toThrow('Orca is shutting down.')
    const stop = supervisor.stop()
    const settled = vi.fn()
    void stop.then(settled, settled)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(settled).not.toHaveBeenCalled()
    expect(state.children).toHaveLength(1)
    child.emit('exit', 0)
    await stop
    await demand
    expect(state.children).toHaveLength(1)
    expect(child.kill).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
})

function createFakeTrustedWindow(id: number) {
  const posted: { channel: string; data: unknown }[] = []
  const frame = {
    postMessage: vi.fn((channel: string, data: unknown) => {
      posted.push({ channel, data })
    })
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Minimal WebContents test double for connection state broadcasts.
  const contents = { id, isDestroyed: () => false, mainFrame: frame } as unknown as WebContents
  return { contents, posted }
}

function emitRuntimeReady(child: EventEmitter, incarnation: string): void {
  child.emit('message', {
    type: 'ready',
    protocol: 1,
    capabilities: ['usage', 'runtime'],
    incarnation
  })
}

async function stopSupervisorWithFakeTimers(supervisor: BackendSupervisor): Promise<void> {
  const stopPromise = supervisor.stop()
  await vi.advanceTimersByTimeAsync(20_000)
  await stopPromise
}

describe('BackendSupervisor runtime role state machine', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    state.children.length = 0
    state.ipcHandlers.clear()
    state.ipcListeners.clear()
    state.breadcrumbs.length = 0
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('defaults desktop core owner switch to main and enables backend only for exact opt-in', () => {
    const warnings: string[] = []
    expect(readDesktopCoreOwner({}, (msg) => warnings.push(msg))).toBe('main')
    expect(
      readDesktopCoreOwner({ ORCA_DESKTOP_CORE_OWNER: 'backend' }, (msg) => warnings.push(msg))
    ).toBe('backend')
    expect(
      readDesktopCoreOwner({ ORCA_DESKTOP_CORE_OWNER: 'invalid' }, (msg) => warnings.push(msg))
    ).toBe('main')
    expect(warnings).toHaveLength(1)
  })

  it('starts eagerly, never idle-stops, requires runtime capability, and publishes state to windows', async () => {
    const win = createFakeTrustedWindow(101)
    const transitions: BackendConnectionState[] = []
    const supervisor = new BackendSupervisor(emptyStore, {
      role: 'runtime',
      startupProgressTimeoutMs: 5_000,
      listTrustedWindows: () => [win.contents]
    })
    supervisor.onConnectionStateChanged((next) => transitions.push(next))

    expect(state.children).toHaveLength(1)
    expect(supervisor.getConnectionState().phase).toBe('starting')

    const child = state.children[0]
    child.emit('message', {
      type: 'ready',
      protocol: 1,
      capabilities: ['usage'],
      incarnation: 'inc-missing-cap'
    })
    expect(supervisor.getConnectionState().phase).toBe('starting')

    await vi.advanceTimersByTimeAsync(4_000)
    child.emit('message', {
      type: 'startup-progress',
      incarnation: 'inc-rt-1',
      stage: 'migrations'
    })
    await vi.advanceTimersByTimeAsync(4_000)
    expect(child.kill).not.toHaveBeenCalled()

    emitRuntimeReady(child, 'inc-rt-1')
    expect(supervisor.getConnectionState()).toEqual({
      connected: true,
      unavailable: false,
      phase: 'ready',
      incarnation: 'inc-rt-1'
    })
    expect(win.posted).toEqual([
      { channel: BACKEND_CONNECTION_CHANGED, data: { connected: true, unavailable: false } }
    ])
    expect(transitions.at(-1)?.phase).toBe('ready')

    // Complete a control call, then verify runtime never idle-stops.
    const bootstrapPort = child.posted[0]?.ports[0]
    if (isBootstrapPort(bootstrapPort)) {
      bootstrapPort.on('message', (event: { data: { id?: string } }) => {
        if (event.data?.id) {
          bootstrapPort.postMessage({
            id: event.data.id,
            ok: true,
            result: { ok: true },
            _meta: { runtimeId: 'inc-rt-1' }
          })
        }
      })
    }
    await expect(supervisor.callControl('claudeUsage:getSummary', {})).resolves.toEqual({
      ok: true
    })
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(child.kill).not.toHaveBeenCalled()
    expect(state.children).toHaveLength(1)
    await stopSupervisorWithFakeTimers(supervisor)
  })

  it('restarts with exponential backoff without open views, gives up after 3 failures in 5 minutes, and recovers on explicit restart', async () => {
    const win = createFakeTrustedWindow(202)
    const supervisor = new BackendSupervisor(emptyStore, {
      role: 'runtime',
      restartBaseDelayMs: 250,
      maxRestartsInWindow: 3,
      listTrustedWindows: () => [win.contents]
    })

    // A crash older than 5 minutes expires and does not count toward the 3-in-5m give-up window.
    emitRuntimeReady(state.children[0], 'inc-old')
    state.children[0].emit('exit', 1)
    await vi.advanceTimersByTimeAsync(500)
    expect(state.children).toHaveLength(2)
    emitRuntimeReady(state.children[1], 'inc-0')
    await vi.advanceTimersByTimeAsync(5 * 60_000 + 1)

    state.children[1].emit('exit', 137)
    expect(supervisor.getConnectionState().phase).toBe('reconnecting')
    expect(state.breadcrumbs).toContainEqual(
      expect.objectContaining({
        name: 'backend_process_exited',
        data: expect.objectContaining({ exitCode: 137, expected: false, incarnation: 'inc-0' })
      })
    )

    await vi.advanceTimersByTimeAsync(499)
    expect(state.children).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(state.children).toHaveLength(3)

    state.children[2].emit('exit', 1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(state.children).toHaveLength(4)

    state.children[3].emit('exit', 1)
    expect(supervisor.getConnectionState()).toEqual({
      connected: false,
      unavailable: true,
      phase: 'unavailable',
      incarnation: null
    })
    expect(win.posted.at(-1)).toEqual({
      channel: BACKEND_CONNECTION_CHANGED,
      data: { connected: false, unavailable: true }
    })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(state.children).toHaveLength(4)
    await expect(supervisor.callRuntimeControl('runtime-call.dispatch', {})).rejects.toThrow(
      'Orca backend disconnected'
    )
    expect(state.children).toHaveLength(4)

    const restartPromise = supervisor.restart()
    expect(state.children).toHaveLength(5)
    emitRuntimeReady(state.children[4], 'inc-recovered')
    await expect(restartPromise).resolves.toBeUndefined()
    expect(supervisor.getConnectionState().incarnation).toBe('inc-recovered')
    await stopSupervisorWithFakeTimers(supervisor)
    await expect(supervisor.callControl('claudeUsage:getSummary', {})).rejects.toThrow(
      'Orca is shutting down.'
    )
  })

  it('escalates SIGKILL and only restarts after confirming death when a killed startup child misses exit', async () => {
    let alive = true
    const forceKilled: number[] = []
    const supervisor = new BackendSupervisor(emptyStore, {
      role: 'runtime',
      startupProgressTimeoutMs: 2_000,
      killExitGraceMs: 1_000,
      killConfirmMs: 100,
      restartBaseDelayMs: 250,
      isProcessAlive: () => alive,
      forceKillPid: (pid) => {
        forceKilled.push(pid)
        alive = false
      }
    })
    const wedgedChild = state.children[0]
    wedgedChild.kill = vi.fn(() => true)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(forceKilled).toEqual([wedgedChild.pid])
    expect(supervisor.getConnectionState().phase).toBe('reconnecting')
    await vi.advanceTimersByTimeAsync(500)
    expect(state.children).toHaveLength(2)
    wedgedChild.emit('exit', 137)
    emitRuntimeReady(state.children[1], 'inc-after-missed-exit')
    expect(supervisor.getConnectionState().phase).toBe('ready')
    await stopSupervisorWithFakeTimers(supervisor)
  })

  it('retains ownership and blocks duplicate spawn if a wedged process stays alive after SIGKILL', async () => {
    const forceKilled: number[] = []
    const supervisor = new BackendSupervisor(emptyStore, {
      role: 'runtime',
      startupProgressTimeoutMs: 2_000,
      killExitGraceMs: 1_000,
      killConfirmMs: 100,
      restartBaseDelayMs: 250,
      isProcessAlive: () => true,
      forceKillPid: (pid) => {
        forceKilled.push(pid)
      }
    })
    const stuckChild = state.children[0]
    stuckChild.kill = vi.fn(() => true)
    await vi.advanceTimersByTimeAsync(6_000)
    expect(forceKilled).toEqual([stuckChild.pid])
    expect(state.children).toHaveLength(1)
    await expect(supervisor.restart()).rejects.toThrow(/still shutting down/i)
    expect(state.children).toHaveLength(1)
    stuckChild.emit('exit', 9)
    await vi.advanceTimersByTimeAsync(500)
    expect(state.children).toHaveLength(2)
    await stopSupervisorWithFakeTimers(supervisor)
  })

  it('recovers via fallback when child emits error without exit', async () => {
    const supervisor = new BackendSupervisor(emptyStore, {
      role: 'runtime',
      startupProgressTimeoutMs: 10_000,
      killExitGraceMs: 500,
      restartBaseDelayMs: 250,
      isProcessAlive: () => false
    })
    const brokenChild = state.children[0]
    brokenChild.kill = vi.fn(() => true)
    brokenChild.emit('error', new Error('spawn failed'))
    expect(brokenChild.kill).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(state.children).toHaveLength(2)
    await stopSupervisorWithFakeTimers(supervisor)
  })

  it('probes and kills a wedged backend when a trusted renderer reports a document RPC stall', async () => {
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://127.0.0.1:5173/index.html')
    try {
      const supervisor = new BackendSupervisor(emptyStore, {
        role: 'runtime',
        stallTimeoutMs: 30_000,
        probeTimeoutMs: 500
      })
      const child = state.children[0]
      emitRuntimeReady(child, 'inc-renderer-stall')
      const listeners = state.ipcListeners.get(BACKEND_STALL_REPORT)
      expect(listeners?.size).toBe(1)
      const trustedSender = {
        id: 501,
        isDestroyed: () => false,
        getType: () => 'window',
        getURL: () => 'http://127.0.0.1:5173/index.html'
      }
      for (const listener of listeners ?? []) {
        listener({ sender: trustedSender })
      }
      await vi.advanceTimersByTimeAsync(499)
      expect(child.kill).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(child.kill).toHaveBeenCalledTimes(1)
      await stopSupervisorWithFakeTimers(supervisor)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('does not stall-kill before readiness in runtime role, and kills after readiness', async () => {
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://127.0.0.1:5173/index.html')
    try {
      const supervisor = new BackendSupervisor(emptyStore, {
        role: 'runtime',
        startupProgressTimeoutMs: 30_000,
        stallTimeoutMs: 1_000,
        probeTimeoutMs: 500
      })
      const child = state.children[0]
      // Trigger a liveness probe before readiness; it must expire without killing the child.
      const trustedSender = {
        id: 502,
        isDestroyed: () => false,
        getType: () => 'window',
        getURL: () => 'http://127.0.0.1:5173/index.html'
      }
      for (const listener of state.ipcListeners.get(BACKEND_STALL_REPORT) ?? []) {
        listener({ sender: trustedSender })
      }
      await vi.advanceTimersByTimeAsync(5_000)
      expect(child.kill).not.toHaveBeenCalled()

      emitRuntimeReady(child, 'inc-stall-check')
      const wedgedCall = supervisor.callControl('claudeUsage:getSummary', {})
      const rejection = expect(wedgedCall).rejects.toThrow(/disconnected/i)
      await vi.advanceTimersByTimeAsync(1_500)
      expect(child.kill).toHaveBeenCalledTimes(1)
      await rejection
      await supervisor.stop()
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
