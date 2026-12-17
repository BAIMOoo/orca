import { app, ipcMain, type IpcMainEvent, type UtilityProcess, type WebContents } from 'electron'
import {
  BACKEND_PORT_REQUEST,
  BACKEND_STALL_REPORT,
  type AutomationUsageClient,
  type BackendConnectionState,
  type BackendSupervisorRole
} from '../../shared/backend/backend-service-contract'
import { ORCA_DESKTOP_CORE_OWNER_IS_BACKEND } from '../../shared/backend/desktop-core-owner-switch'
import { ManagedOrcadEventWindow } from '../managed-server/lifecycle/orcad-managed-event-window'
import { ORCAD_SHUTDOWN_DEADLINE_MS } from '../orcad/host-lifecycle/managed-stop/orcad-stop-deadlines'
import {
  backendDocumentRole,
  BackendIdleStop,
  listBackendWindows,
  stopBackendUtilityChild
} from './backend-desktop-capabilities'
import { BackendDocumentPortBroker } from './backend-document-port-broker'
import {
  backendRoleMessages,
  createConnectionStateTracker,
  type BackendSupervisorOptions
} from './backend-supervisor-state'
import type { UsageWorktreeSource } from '../usage/worktree-attribution/usage-worktree-metadata'

export { captureBackendBootstrap } from './backend-bootstrap'
export type { BackendSupervisorOptions } from './backend-supervisor-state'
import { capturedBootstrap } from './backend-bootstrap'
import { spawnBackendChild } from './backend-supervisor-child'

/** In-flight RPC stall timeout; no timer runs while the backend is idle. */
export const BACKEND_RPC_STALL_TIMEOUT_MS = 30_000

export class BackendSupervisor {
  readonly role: BackendSupervisorRole
  private backend: ReturnType<typeof spawnBackendChild> | null = null
  private disposeFailedStartup?: () => boolean
  private desiredRunning = true
  private restartTimer: ReturnType<typeof setTimeout> | undefined
  private readonly failures = new ManagedOrcadEventWindow(5 * 60_000, Date.now)
  private incarnation: string | undefined
  private readonly documents: BackendDocumentPortBroker
  private readonly connectionTracker: ReturnType<typeof createConnectionStateTracker>
  private readonly idleStop = new BackendIdleStop(
    () =>
      this.role !== 'runtime' &&
      this.incarnation !== undefined &&
      this.desiredRunning &&
      this.documents.size === 0 &&
      this.activeControlCalls === 0,
    () => this.stopChild()
  )
  private activeControlCalls = 0
  private stopping?: Promise<void>

  private readonly retireRenderer = (_event: unknown, contents: WebContents): void =>
    this.documents.retireContents(contents.id)

  private readonly onStallReport = (event: IpcMainEvent): void => {
    if (this.desiredRunning && backendDocumentRole(event.sender) !== null) {
      this.backend?.control.probeLiveness()
    }
  }

  constructor(
    private readonly store: UsageWorktreeSource | null,
    private readonly options?: BackendSupervisorOptions
  ) {
    if (!capturedBootstrap) {
      throw new Error('Backend paths were not captured during preflight.')
    }
    this.role = options?.role ?? (ORCA_DESKTOP_CORE_OWNER_IS_BACKEND ? 'runtime' : 'usage')
    this.documents = new BackendDocumentPortBroker({
      isDesiredRunning: () => this.desiredRunning,
      onActivity: () => this.idleStop.clear(),
      onDocumentRetired: (id) => {
        if (!this.idleStop.pending) {
          this.backend?.child.postMessage({ type: 'retire', document: id })
        }
        this.idleStop.schedule()
      },
      acquireReady: (admittedPurpose) => ({
        ready: admittedPurpose === 'recovery' ? this.availableReadiness() : this.ensureReady(true),
        child: this.backend?.child ?? null
      }),
      getCurrentChild: () => this.backend?.child ?? null,
      getIncarnation: () => this.incarnation,
      listBroadcastTargets:
        this.role === 'runtime'
          ? (options?.listTrustedWindows ?? (() => listBackendWindows(true)))
          : undefined
    })
    this.connectionTracker = createConnectionStateTracker(
      this.role,
      () => this.desiredRunning,
      (connected, unavailable) => this.documents.notifyConnectionChanged(connected, unavailable),
      this.role === 'runtime'
        ? (options?.listTrustedWindows ?? (() => listBackendWindows(false)))
        : undefined
    )
    app.on('render-process-gone', this.retireRenderer)
    if (this.role === 'runtime') {
      ipcMain.on?.(BACKEND_STALL_REPORT, this.onStallReport)
    }
    ipcMain.handle(
      BACKEND_PORT_REQUEST,
      async (event, token: unknown, purpose: unknown = 'demand') => {
        if (purpose === 'demand' && this.idleStop.pending && this.desiredRunning) {
          await this.idleStop.waitForDocument(event, token)
        }
        return this.documents.handlePortRequest(event, token, purpose)
      }
    )
    if (this.role === 'runtime') {
      void this.ensureReady(false).catch(() => {})
    }
  }

  getConnectionState = (): BackendConnectionState => this.connectionTracker.current
  onConnectionStateChanged = (listener: (state: BackendConnectionState) => void): (() => void) =>
    this.connectionTracker.onChange(listener)
  restart = (): Promise<void> => this.ensureReady(true)

  automationClient(provider: 'claudeUsage' | 'codexUsage'): AutomationUsageClient {
    return {
      getAutomationRunUsage: async (input) =>
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The private usage service returns its typed automation result for this provider method.
        (await this.callControl(`${provider}:getAutomationRunUsage`, input)) as Awaited<
          ReturnType<AutomationUsageClient['getAutomationRunUsage']>
        >
    }
  }

  /** Forwards a runtime call without resetting crash backoff or bypassing the give-up cap. */
  callRuntimeControl = (
    method: string,
    params: unknown,
    signal?: AbortSignal,
    options?: { idleExempt?: boolean }
  ): Promise<unknown> => this.invokeControl(method, params, signal, false, options)
  callControl = (method: string, params: unknown, signal?: AbortSignal): Promise<unknown> =>
    this.invokeControl(method, params, signal, true)
  private async invokeControl(
    method: string,
    params: unknown,
    signal: AbortSignal | undefined,
    ensureStart: boolean,
    options?: { idleExempt?: boolean }
  ): Promise<unknown> {
    this.idleStop.clear()
    this.activeControlCalls += 1
    try {
      if (ensureStart && this.idleStop.pending && this.desiredRunning) {
        await this.idleStop.pending
      }
      const ready = ensureStart ? this.ensureReady(true) : this.availableReadiness()
      const control = this.backend?.control
      if (!ready) {
        throw new Error(backendRoleMessages(this.role).disconnected)
      }
      await ready
      if (!this.desiredRunning || !control || this.backend?.control !== control) {
        throw new Error(backendRoleMessages(this.role).disconnected)
      }
      return await control.call(method, params, signal, options)
    } finally {
      this.activeControlCalls -= 1
      this.idleStop.schedule()
    }
  }

  private clearChildState(): void {
    this.idleStop.clear()
    this.backend = null
    this.incarnation = this.disposeFailedStartup = undefined
  }

  private availableReadiness(): Promise<void> | null {
    return this.idleStop.pending ? null : (this.backend?.ready ?? null)
  }

  private stopChild(): Promise<void> {
    return stopBackendUtilityChild(
      this.backend,
      (candidate) => this.backend?.child === candidate,
      this.options?.forceKillPid
    )
  }

  stop(): Promise<void> {
    this.desiredRunning = false
    this.stopping ??= Promise.resolve().then(async () => {
      this.idleStop.clear()
      app.off('render-process-gone', this.retireRenderer)
      clearTimeout(this.restartTimer)
      this.restartTimer = undefined
      this.connectionTracker.dispose()
      this.documents.retireAll()
      if (this.role === 'runtime') {
        ipcMain.off?.(BACKEND_STALL_REPORT, this.onStallReport)
      }
      ipcMain.removeHandler(BACKEND_PORT_REQUEST)
      await (this.idleStop.pending ?? this.stopChild())
    })
    return this.stopping
  }

  private scheduleRestart(): void {
    const recentFailures = this.failures.recent('backend').length
    const maxRestarts = this.options?.maxRestartsInWindow ?? 3
    if (
      !this.desiredRunning ||
      (this.role !== 'runtime' && this.documents.size === 0) ||
      recentFailures >= maxRestarts
    ) {
      return
    }
    const timer = setTimeout(
      () => {
        if (this.restartTimer === timer) {
          this.restartTimer = undefined
          void this.ensureReady(false).catch(() => {})
        }
      },
      (this.options?.restartBaseDelayMs ?? 250) * 2 ** recentFailures
    )
    this.restartTimer = timer
  }

  private async ensureReady(explicit: boolean): Promise<void> {
    if (this.idleStop.pending && this.desiredRunning) {
      await this.idleStop.pending
    }
    if (!this.desiredRunning) {
      throw new Error('Orca is shutting down.')
    }
    if (explicit && this.disposeFailedStartup && !this.disposeFailedStartup()) {
      throw new Error('Previous Orca backend process is still shutting down. Try again shortly.')
    }
    if (this.backend) {
      return this.backend.ready
    }
    if (explicit) {
      this.failures.forget('backend')
      clearTimeout(this.restartTimer)
      this.restartTimer = undefined
    }
    if (this.failures.recent('backend').length >= (this.options?.maxRestartsInWindow ?? 3)) {
      throw new Error(backendRoleMessages(this.role).startFailed)
    }
    const spawned = spawnBackendChild({
      role: this.role,
      store: this.store,
      options: this.options,
      stallTimeoutMs: this.options?.stallTimeoutMs ?? BACKEND_RPC_STALL_TIMEOUT_MS,
      startupTimeoutMs: this.options?.startupProgressTimeoutMs ?? ORCAD_SHUTDOWN_DEADLINE_MS * 2,
      killExitGraceMs: this.options?.killExitGraceMs ?? ORCAD_SHUTDOWN_DEADLINE_MS,
      isCurrent: (candidate) => this.backend?.child === candidate && !this.idleStop.pending,
      isDesiredRunning: () => this.desiredRunning,
      isIdleRetired: (candidate) =>
        this.backend?.child === candidate && this.idleStop.pending !== undefined,
      onDisposer: (candidate, ready, dispose) => {
        if (this.backend?.child === candidate && this.backend.ready === ready) {
          this.disposeFailedStartup = () => (dispose() ? (this.clearChildState(), true) : false)
        }
      },
      onReady: (candidate, incarnation) => {
        if (this.backend?.child === candidate) {
          this.incarnation = incarnation
          this.connectionTracker.update(
            { connected: true, unavailable: false, phase: 'ready', incarnation },
            true
          )
          this.idleStop.schedule()
        }
      },
      onExited: (candidate) => this.handleChildExit(candidate)
    })
    this.backend = spawned
    const phase = this.connectionTracker.current.phase
    if (phase === 'stopped' || phase === 'unavailable') {
      this.connectionTracker.update(
        { connected: false, unavailable: false, phase: 'starting', incarnation: null },
        false
      )
    }
    return spawned.ready
  }

  private handleChildExit(candidate: UtilityProcess): void {
    if (this.backend?.child !== candidate) {
      return
    }
    this.backend.control.close()
    this.clearChildState()
    const unexpected = !this.idleStop.finishDrain() && this.desiredRunning
    if (unexpected) {
      this.failures.record('backend')
    }
    const unavailable =
      unexpected &&
      this.failures.recent('backend').length >= (this.options?.maxRestartsInWindow ?? 3)
    const willRestart =
      unexpected && !unavailable && (this.role === 'runtime' || this.documents.size > 0)
    const phase = !unexpected
      ? 'stopped'
      : unavailable
        ? 'unavailable'
        : willRestart
          ? 'reconnecting'
          : 'stopped'
    this.connectionTracker.update({ connected: false, unavailable, phase, incarnation: null }, true)
    if (unexpected) {
      this.scheduleRestart()
    }
  }
}
