import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { agyCredentialPresence } from '../../antigravity/agy-credential-presence'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../../antigravity/antigravity-acp-launch-spec'
import { antigravityHostAccountHome } from '../../antigravity/antigravity-host-acp'
import { createStructuredAgentSessionLogger } from '../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import {
  readStructuredChatNamingTelemetry,
  resetStructuredChatNamingTelemetryForTests
} from '../../native-chat/conversation-naming/structured-chat-naming-telemetry'
import { createLocalFileSink } from '../../observability/local-file-sink'
import { setActiveSink } from '../../observability/tracer'
import { ACP_PROTOCOL_VERSION } from '../generated/acp-protocol.generated'
import { AcpLaunchGate } from '../launch/acp-launch-gate'
import { FakeAcpChild } from '../process/testing/acp-scripted-connection.test-fixture'
import { AcpTextTasks } from './acp-text-task'
import type { AcpTextTaskSkipReason } from './acp-text-task-launch'

vi.mock('../../antigravity/agy-credential-presence', () => ({ agyCredentialPresence: vi.fn() }))

it('escapes slash commands throughout the Antigravity naming prompt sent over ACP', async () => {
  resetStructuredChatNamingTelemetryForTests()
  vi.mocked(agyCredentialPresence).mockResolvedValue('present')
  const directory = await mkdtemp(join(tmpdir(), 'orca-naming-prompt-'))
  const prompts: unknown[] = []
  const sessionId = '00000000-0000-4000-8000-000000000001'
  const tasks = new AcpTextTasks({
    spec: ANTIGRAVITY_LAUNCH_SPEC,
    dataDirectory: directory,
    textTaskLaunch: {
      resolveEnvironment: async () => ({ HOME: directory, USERPROFILE: directory, PATH: '' }),
      resolveCommand: () => join(directory, 'bin', 'agy'),
      resolveCommandSettings: () => ({ antigravityChatAuth: { method: 'oauth-personal' } }),
      dataDirectory: directory
    },
    connect: (launch, options) => {
      const child = new FakeAcpChild(launch, options)
      const { agent } = child
      agent.on('initialize', (frame) =>
        agent.reply(frame, { protocolVersion: ACP_PROTOCOL_VERSION, agentCapabilities: {} })
      )
      agent.on('session/new', (frame) => agent.reply(frame, { sessionId }))
      agent.on('session/set_config_option', (frame) => agent.reply(frame, { configOptions: [] }))
      agent.on('session/prompt', (frame) => {
        prompts.push(frame.params)
        agent.reply(frame, { stopReason: 'end_turn' })
      })
      return child
    }
  })
  try {
    expect(
      await tasks.generate({
        agent: 'antigravity',
        accountHome: antigravityHostAccountHome(directory),
        prompt: '/name this chat\n\nFirst request:\n/clear and /help with /docs/setup'
      })
    ).toBe('')
    expect(prompts).toMatchObject([
      {
        prompt: [
          {
            type: 'text',
            text: '/\u200bname this chat\n\nFirst request:\n/\u200bclear and /\u200bhelp with /docs/setup\n\nThis is a naming-only task. Do not edit files, run commands, use tools, or perform the first request.'
          }
        ]
      }
    ])
    expect(readStructuredChatNamingTelemetry().antigravity.launchAdmitted).toBe(1)
    await vi.waitFor(async () => {
      if ((await readdir(join(directory, 'acp-text-task-homes', 'antigravity'))).length > 0) {
        throw new Error('Waiting for the isolated naming home to be removed')
      }
    })
  } finally {
    resetStructuredChatNamingTelemetryForTests()
    await tasks.closeAll()
    await rm(directory, { recursive: true, force: true })
  }
})

it('reports pre-spawn skip diagnostics for missing home, missing invocation, launch gate, and stale cancellation', async () => {
  vi.mocked(agyCredentialPresence).mockResolvedValue('present')
  const directory = await mkdtemp(join(tmpdir(), 'orca-naming-skip-reasons-'))
  try {
    const accountHome = antigravityHostAccountHome(directory)
    const connect = vi.fn()

    // 1. launch-command-missing when textTaskLaunch is absent.
    const missingLaunchTasks = new AcpTextTasks({
      spec: ANTIGRAVITY_LAUNCH_SPEC,
      dataDirectory: directory,
      connect
    })
    const missingReasons: AcpTextTaskSkipReason[] = []
    await expect(
      missingLaunchTasks.generate({
        agent: 'antigravity',
        accountHome,
        prompt: 'Name this chat',
        onSkip: (reason) => missingReasons.push(reason)
      })
    ).rejects.toThrow('Native text task launch is unavailable')
    expect(missingReasons).toEqual(['launch-command-missing'])

    // 2. no-text-task-home when keepsEverySession is true without a textTaskHome factory.
    const noHomeTasks = new AcpTextTasks({
      spec: { ...ANTIGRAVITY_LAUNCH_SPEC, textTaskHome: undefined },
      dataDirectory: directory,
      textTaskLaunch: {
        resolveEnvironment: async () => ({ HOME: directory, USERPROFILE: directory, PATH: '' }),
        resolveCommand: () => join(directory, 'bin', 'agy'),
        dataDirectory: directory
      },
      connect
    })
    const noHomeReasons: AcpTextTaskSkipReason[] = []
    expect(
      await noHomeTasks.generate({
        agent: 'antigravity',
        accountHome,
        prompt: 'Name this chat',
        onSkip: (reason) => noHomeReasons.push(reason)
      })
    ).toBeNull()
    expect(noHomeReasons).toEqual(['no-text-task-home'])

    // 3. launch-gate-rejected when launchGate is operating.
    const gate = new AcpLaunchGate('Antigravity')
    const gatedTasks = new AcpTextTasks({
      spec: { ...ANTIGRAVITY_LAUNCH_SPEC, launchGate: gate },
      dataDirectory: directory,
      textTaskLaunch: {
        resolveEnvironment: async () => ({ HOME: directory, USERPROFILE: directory, PATH: '' }),
        resolveCommand: () => join(directory, 'bin', 'agy'),
        dataDirectory: directory
      },
      connect
    })
    const gateReasons: AcpTextTaskSkipReason[] = []
    await gate.run(
      async () => {},
      async () => {
        await expect(
          gatedTasks.generate({
            agent: 'antigravity',
            accountHome,
            prompt: 'Name this chat',
            onSkip: (reason) => gateReasons.push(reason)
          })
        ).rejects.toThrow()
      }
    )
    expect(gateReasons).toEqual(['launch-gate-rejected'])

    // 4. stale-or-cancelled when shouldExecute returns false before spawn.
    const staleTasks = new AcpTextTasks({
      spec: ANTIGRAVITY_LAUNCH_SPEC,
      dataDirectory: directory,
      textTaskLaunch: {
        resolveEnvironment: async () => ({ HOME: directory, USERPROFILE: directory, PATH: '' }),
        resolveCommand: () => join(directory, 'bin', 'agy'),
        resolveCommandSettings: () => ({ antigravityChatAuth: { method: 'oauth-personal' } }),
        dataDirectory: directory
      },
      connect
    })
    const staleReasons: AcpTextTaskSkipReason[] = []
    expect(
      await staleTasks.generate({
        agent: 'antigravity',
        accountHome,
        prompt: 'Name this chat',
        shouldExecute: () => false,
        onSkip: (reason) => staleReasons.push(reason)
      })
    ).toBeNull()
    expect(staleReasons).toEqual(['stale-or-cancelled'])
    expect(connect).not.toHaveBeenCalled()
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('settles timeout immediately when close exit is unproven and defers isolated home cleanup until child exit', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  vi.mocked(agyCredentialPresence).mockResolvedValue('present')
  const directory = await mkdtemp(join(tmpdir(), 'orca-naming-timeout-unproven-'))
  const warn = vi.fn()
  let spawnedChild: FakeAcpChild | undefined
  const promptReceived = Promise.withResolvers<void>()
  const tasks = new AcpTextTasks({
    spec: ANTIGRAVITY_LAUNCH_SPEC,
    dataDirectory: directory,
    logger: { warn, error: vi.fn() },
    textTaskLaunch: {
      resolveEnvironment: async () => ({ HOME: directory, USERPROFILE: directory, PATH: '' }),
      resolveCommand: () => join(directory, 'bin', 'agy'),
      resolveCommandSettings: () => ({ antigravityChatAuth: { method: 'oauth-personal' } }),
      dataDirectory: directory
    },
    connect: (launch, options) => {
      const child = new FakeAcpChild(launch, options)
      spawnedChild = child
      child.proveClose = async () => false
      const { agent } = child
      agent.on('initialize', (frame) =>
        agent.reply(frame, { protocolVersion: ACP_PROTOCOL_VERSION, agentCapabilities: {} })
      )
      agent.on('session/new', (frame) =>
        agent.reply(frame, { sessionId: '00000000-0000-4000-8000-000000000099' })
      )
      agent.on('session/set_config_option', (frame) => agent.reply(frame, { configOptions: [] }))
      // Intentionally never reply to session/prompt so deadline triggers timeout.
      agent.on('session/prompt', () => {
        promptReceived.resolve()
      })
      return child
    }
  })
  try {
    let settledError: unknown
    const run = tasks
      .generate({
        agent: 'antigravity',
        accountHome: antigravityHostAccountHome(directory),
        prompt: 'Hang on prompt',
        shouldExecute: () => true
      })
      .catch((error: unknown) => {
        settledError = error
      })

    await promptReceived.promise
    await vi.advanceTimersByTimeAsync(65_000)
    await run

    expect(settledError).toBeInstanceOf(Error)
    expect(settledError instanceof Error ? settledError.message : null).toBe(
      'Chat naming timed out'
    )
    expect(spawnedChild?.closes).toBe(1)
    expect(warn).toHaveBeenCalledWith(
      'Naming helper exit is unproven; retained for cleanup',
      expect.objectContaining({ scope: 'acp-text-task' })
    )

    // While child exit is unproven, isolated run home stays retained on disk.
    const homesDir = join(directory, 'acp-text-task-homes', 'antigravity')
    expect((await readdir(homesDir)).length).toBe(1)

    // Once the child eventually exits, deferred cleanup removes the isolated run home.
    vi.useRealTimers()
    spawnedChild?.exit()
    await vi.waitFor(async () => {
      expect(await readdir(homesDir)).toEqual([])
    })
  } finally {
    vi.useRealTimers()
    spawnedChild?.exit()
    await tasks.closeAll()
    await rm(directory, { recursive: true, force: true })
  }
})

it('reports launch-command-missing when connection fails with provider-executable-missing', async () => {
  vi.mocked(agyCredentialPresence).mockResolvedValue('present')
  const directory = await mkdtemp(join(tmpdir(), 'orca-naming-missing-exec-'))
  const tasks = new AcpTextTasks({
    spec: ANTIGRAVITY_LAUNCH_SPEC,
    dataDirectory: directory,
    textTaskLaunch: {
      resolveEnvironment: async () => ({ HOME: directory, USERPROFILE: directory, PATH: '' }),
      resolveCommand: () => join(directory, 'bin', 'agy'),
      resolveCommandSettings: () => ({ antigravityChatAuth: { method: 'oauth-personal' } }),
      dataDirectory: directory
    },
    connect: (launch, options) => {
      const child = new FakeAcpChild(launch, options)
      child.spawnAbsence = 'executable'
      queueMicrotask(() => child.exit({ code: null, signal: null, processless: true }))
      return child
    }
  })
  try {
    const reasons: AcpTextTaskSkipReason[] = []
    await expect(
      tasks.generate({
        agent: 'antigravity',
        accountHome: antigravityHostAccountHome(directory),
        prompt: 'Name this chat',
        onSkip: (reason) => reasons.push(reason)
      })
    ).rejects.toThrow()
    expect(reasons).toEqual(['launch-command-missing'])
  } finally {
    await tasks.closeAll()
    await rm(directory, { recursive: true, force: true })
  }
})

describe('b2-b10-bounded-cleanup', () => {
  it('redacts ACP protocol cancel cleanup errors from production NDJSON traces', async () => {
    vi.mocked(agyCredentialPresence).mockResolvedValue('present')
    const directory = await mkdtemp(join(tmpdir(), 'orca-naming-b2-'))
    const traceFile = join(directory, 'trace.ndjson')
    const sink = createLocalFileSink({ filePath: traceFile, batchWindowMs: 10 })
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const sentinelUrl = 'https://secret-gateway.example.invalid/v1?token=TOPSECRET_B2'
    const tasks = new AcpTextTasks({
      spec: ANTIGRAVITY_LAUNCH_SPEC,
      dataDirectory: directory,
      logger: createStructuredAgentSessionLogger(),
      textTaskLaunch: {
        resolveEnvironment: async () => ({ HOME: directory, USERPROFILE: directory, PATH: '' }),
        resolveCommand: () => join(directory, 'bin', 'agy'),
        resolveCommandSettings: () => ({ antigravityChatAuth: { method: 'oauth-personal' } }),
        dataDirectory: directory
      },
      connect: (launch, options) => {
        const child = new FakeAcpChild(launch, options)
        const { agent } = child
        agent.on('initialize', (frame) =>
          agent.reply(frame, { protocolVersion: ACP_PROTOCOL_VERSION, agentCapabilities: {} })
        )
        agent.on('session/new', (frame) =>
          agent.reply(frame, { sessionId: '00000000-0000-4000-8000-0000000000b2' })
        )
        agent.on('session/set_config_option', (frame) => agent.reply(frame, { configOptions: [] }))
        agent.on('session/prompt', () => {
          child.stderr = `Gateway connection failed: ${sentinelUrl}`
          child.exit({ code: 1, signal: null, processless: false })
        })
        return child
      }
    })
    try {
      setActiveSink(sink)
      await expect(
        tasks.generate({
          agent: 'antigravity',
          accountHome: antigravityHostAccountHome(directory),
          prompt: 'Trigger gateway stderr exit',
          shouldExecute: () => true
        })
      ).rejects.toThrow()
      sink.flush()
      const ndjson = await readFile(traceFile, 'utf8')
      expect(ndjson).toContain('agentSession.acp-text-task')
      expect(ndjson).toContain('ACP text task cancel failed')
      expect(ndjson).not.toContain('secret-gateway.example.invalid')
      expect(ndjson).not.toContain(sentinelUrl)
      expect(ndjson).not.toContain('TOPSECRET_B2')
      expect(JSON.stringify(warnSpy.mock.calls)).not.toContain('secret-gateway.example.invalid')
      expect(JSON.stringify(warnSpy.mock.calls)).not.toContain(sentinelUrl)
    } finally {
      warnSpy.mockRestore()
      setActiveSink(null)
      sink.close()
      await tasks.closeAll()
      await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    }
  })

  it('bounds unproven leftover helpers across retries, releases slot on exit, and keeps normal completion waiting for rootExited', async () => {
    vi.mocked(agyCredentialPresence).mockResolvedValue('present')
    const directory = await mkdtemp(join(tmpdir(), 'orca-naming-b10-'))
    const spawned: FakeAcpChild[] = []
    let mode: 'b10-timeout' | 'b10-recover' | 'b10-normal-unproven' = 'b10-timeout'
    let promptReceived = Promise.withResolvers<void>()
    const tasks = new AcpTextTasks({
      spec: ANTIGRAVITY_LAUNCH_SPEC,
      dataDirectory: directory,
      logger: { warn: vi.fn(), error: vi.fn() },
      textTaskLaunch: {
        resolveEnvironment: async () => ({ HOME: directory, USERPROFILE: directory, PATH: '' }),
        resolveCommand: () => join(directory, 'bin', 'agy'),
        resolveCommandSettings: () => ({ antigravityChatAuth: { method: 'oauth-personal' } }),
        dataDirectory: directory
      },
      connect: (launch, options) => {
        const child = new FakeAcpChild(launch, options)
        spawned.push(child)
        const sessionId = `00000000-0000-4000-8000-00000000010${spawned.length}`
        const { agent } = child
        agent.on('initialize', (frame) =>
          agent.reply(frame, { protocolVersion: ACP_PROTOCOL_VERSION, agentCapabilities: {} })
        )
        agent.on('session/new', (frame) => agent.reply(frame, { sessionId }))
        agent.on('session/set_config_option', (frame) => agent.reply(frame, { configOptions: [] }))
        if (mode === 'b10-timeout') {
          child.proveClose = async () => false
          agent.on('session/prompt', () => promptReceived.resolve())
        } else if (mode === 'b10-normal-unproven') {
          child.proveClose = async () => false
          agent.on('session/prompt', (frame) => {
            agent.notify('session/update', {
              sessionId,
              update: {
                sessionUpdate: 'agent_message_chunk',
                content: { type: 'text', text: 'Normal Completed Title' }
              }
            })
            agent.reply(frame, { stopReason: 'end_turn' })
          })
        } else {
          agent.on('session/prompt', (frame) => {
            agent.notify('session/update', {
              sessionId,
              update: {
                sessionUpdate: 'agent_message_chunk',
                content: { type: 'text', text: 'Recovered Title' }
              }
            })
            agent.reply(frame, { stopReason: 'end_turn' })
          })
        }
        return child
      }
    })
    const homesDir = join(directory, 'acp-text-task-homes', 'antigravity')
    try {
      // 1. Timeout with unproven exit settles promptly, retries stay bounded to 1 helper & 1 home.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
      const timedOut = tasks
        .generate({
          agent: 'antigravity',
          accountHome: antigravityHostAccountHome(directory),
          prompt: 'Hang on first timeout',
          shouldExecute: () => true
        })
        .catch((error: unknown) => error)
      await promptReceived.promise
      await vi.advanceTimersByTimeAsync(65_000)
      const timeoutError = await timedOut
      vi.useRealTimers()
      expect(timeoutError).toBeInstanceOf(Error)
      expect(timeoutError instanceof Error ? timeoutError.message : null).toBe(
        'Chat naming timed out'
      )
      const lingering = spawned[0]!
      expect(spawned).toHaveLength(1)
      expect(lingering.closes).toBe(1)
      expect((await readdir(homesDir)).length).toBe(1)

      mode = 'b10-recover'
      for (const expectedCloses of [2, 3]) {
        const reasons: AcpTextTaskSkipReason[] = []
        expect(
          await tasks.generate({
            agent: 'antigravity',
            accountHome: antigravityHostAccountHome(directory),
            prompt: 'Retry while helper exit is still unproven',
            shouldExecute: () => true,
            onSkip: (reason) => reasons.push(reason)
          })
        ).toBeNull()
        expect(reasons).toEqual(['launch-gate-rejected'])
        expect(lingering.closes).toBe(expectedCloses)
        expect(spawned).toHaveLength(1)
        expect((await readdir(homesDir)).length).toBe(1)
      }

      // 2. Counterexample (S2): once lingering helper exits and disposes, retry runs and succeeds.
      lingering.exit()
      await vi.waitFor(async () => expect(await readdir(homesDir)).toEqual([]))
      expect(
        await tasks.generate({
          agent: 'antigravity',
          accountHome: antigravityHostAccountHome(directory),
          prompt: 'Retry after exit releases slot',
          shouldExecute: () => true
        })
      ).toBe('Recovered Title')
      expect(spawned).toHaveLength(2)
      await vi.waitFor(async () => expect(await readdir(homesDir)).toEqual([]))

      // 3. Baseline preservation: normal non-timeout completion still waits for rootExited.
      mode = 'b10-normal-unproven'
      let normalSettled: string | null | undefined
      const normalRun = tasks
        .generate({
          agent: 'antigravity',
          accountHome: antigravityHostAccountHome(directory),
          prompt: 'Normal completion with unproven close',
          shouldExecute: () => true
        })
        .then((value) => {
          normalSettled = value
        })
      await vi.waitFor(() => expect(spawned).toHaveLength(3))
      const normalChild = spawned[2]!
      await vi.waitFor(() => expect(normalChild.closes).toBe(1))
      const blockedReasons: AcpTextTaskSkipReason[] = []
      expect(
        await tasks.generate({
          agent: 'antigravity',
          accountHome: antigravityHostAccountHome(directory),
          prompt: 'Concurrent retry while normal completion awaits rootExited',
          shouldExecute: () => true,
          onSkip: (reason) => blockedReasons.push(reason)
        })
      ).toBeNull()
      expect(blockedReasons).toEqual(['launch-gate-rejected'])
      expect(normalChild.closes).toBe(2)
      expect(spawned).toHaveLength(3)
      expect(normalSettled).toBeUndefined()
      expect((await readdir(homesDir)).length).toBe(1)

      normalChild.exit()
      await normalRun
      expect(normalSettled).toBe('Normal Completed Title')
      await vi.waitFor(async () => expect(await readdir(homesDir)).toEqual([]))
    } finally {
      vi.useRealTimers()
      for (const child of spawned) {
        child.exit()
      }
      await tasks.closeAll()
      await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    }
  })
})
