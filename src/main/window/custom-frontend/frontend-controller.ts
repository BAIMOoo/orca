import { readSavedFrontend } from './frontend-preferences'
import { validateFrontendSource, type CustomFrontendSource } from './frontend-source'
import {
  createFrontendBootTimer,
  scheduleFrontendTimer,
  watchCustomFrontend,
  type CustomFrontendWatcher
} from './frontend-watch'
import {
  CUSTOM_FRONTEND_ENTRY_URL,
  INITIAL_CUSTOM_FRONTEND_STATE,
  isCustomFrontendEntryUrl,
  type CustomFrontendActionResult,
  type CustomFrontendControllerDependencies,
  type CustomFrontendDocumentSnapshot,
  type CustomFrontendErrorCode as ErrorCode,
  type CustomFrontendPublicState,
  type CustomFrontendRecoveryReason as RecoveryReason,
  type CustomFrontendSwitchReason as SwitchReason
} from './types'

export type { CustomFrontendControllerDependencies } from './types'

type Source = Extract<CustomFrontendSource, { ok: true }>
type EnableReason = Exclude<SwitchReason, 'restore' | 'safe-mode'>
type Action = () => Promise<CustomFrontendActionResult>
type Destination = Pick<CustomFrontendPublicState, 'mode' | 'directory' | 'lastErrorCode'> | Source

export function createCustomFrontendController(deps: CustomFrontendControllerDependencies) {
  const { webContentsId, profileId, preferences } = deps
  const clock = deps.clock ?? { now: Date.now, schedule: scheduleFrontendTimer }
  let safeMode = deps.safeModeDisabled
  let disposed = false
  let recovering = false
  let pending = Promise.resolve()
  let watcher: CustomFrontendWatcher | undefined
  let state = INITIAL_CUSTOM_FRONTEND_STATE

  function update(patch: Partial<CustomFrontendPublicState>): void {
    if (!disposed) {
      state = { ...state, ...patch }
      deps.onStateChanged({ ...state })
    }
  }

  function result(errorCode: ErrorCode | null = null): CustomFrontendActionResult {
    return { ok: errorCode === null, ...(errorCode && { errorCode }), state: { ...state } }
  }

  function fail(error: ErrorCode, directoryMissing?: true): CustomFrontendActionResult {
    update({ lastErrorCode: error, ...(directoryMissing && { directoryMissing }) })
    return result(error)
  }

  const canceled = (): CustomFrontendActionResult => ({ ...result(), ok: false, canceled: true })
  const live = () => !safeMode && !disposed

  function transact(operation: Action): Promise<CustomFrontendActionResult> {
    const action = pending
      .then(() => (disposed ? canceled() : operation()))
      .catch(() => fail('load_failed'))
    pending = action.then(() => {}).catch(() => {})
    return action
  }

  function snapshot(): CustomFrontendDocumentSnapshot {
    const custom = state.mode === 'custom' && live()
    return Object.freeze({
      mode: safeMode ? 'disabled-by-safe-mode' : state.mode,
      epoch: state.epoch,
      expectedDocumentUrl: custom ? CUSTOM_FRONTEND_ENTRY_URL : (deps.bundledDocumentUrl ?? null),
      approvedRealRoot: custom ? state.directory : null
    })
  }

  function isCurrent(id: number, epoch: number): boolean {
    return live() && id === webContentsId && state.epoch === epoch && state.mode === 'custom'
  }

  const boot = createFrontendBootTimer(clock.schedule, (epoch) => {
    reportRendererGone(webContentsId, epoch, 'boot_timeout')
  })
  const unsubscribeResume = deps.onResume(boot.resume)

  function reportRendererGone(id: number, epoch: number, reason: RecoveryReason = 'load_failed') {
    const canRecover = () =>
      live() &&
      id === webContentsId &&
      state.epoch === epoch &&
      (state.mode === 'custom' || state.mode === 'unavailable')
    if (!canRecover() || recovering) {
      return
    }
    recovering = true
    boot.stop()
    update({ lastErrorCode: reason === 'crashed' ? 'load_failed' : reason })
    void transact(async () => {
      const choice = canRecover() ? await deps.promptRecovery(reason) : null
      switch (canRecover() ? choice : null) {
        case 'restore':
          return restore(true)
        case 'retry':
          return withEnabled('reload', () => reload(true))
        case 'quit':
          deps.quit()
          return canceled()
        case null:
          return canceled()
      }
    })
      .finally(() => {
        recovering = recovering && state.epoch !== epoch
      })
      .catch(() => {})
  }

  function switchDocument(reason: SwitchReason, destination: Destination) {
    watcher?.dispose()
    watcher = undefined
    boot.stop()
    recovering = false
    const epoch = state.epoch + 1
    const target =
      'indexVersion' in destination
        ? { mode: 'custom' as const, directory: destination.approvedRealRoot, lastErrorCode: null }
        : destination
    update({
      ...target,
      epoch,
      updateAvailable: false,
      directoryMissing: target.mode === 'unavailable'
    })
    if ('indexVersion' in destination) {
      watcher = (deps.watch ?? watchCustomFrontend)(
        destination.approvedRealRoot,
        destination.indexVersion,
        {
          onUpdateDetected() {
            if (isCurrent(webContentsId, epoch) && !state.updateAvailable) {
              update({ updateAvailable: true })
            }
          },
          onAvailabilityChanged(error) {
            if (isCurrent(webContentsId, epoch)) {
              update({
                directoryMissing: error !== null,
                ...(error === 'realpath_changed' && { lastErrorCode: error })
              })
            }
          }
        }
      )
      boot.arm(epoch)
    }
    try {
      void deps.navigate(snapshot(), reason)?.catch((error: { code?: string } | null) => {
        if (error?.code !== 'ERR_ABORTED') {
          reportRendererGone(webContentsId, epoch)
        }
      })
      return result(target.lastErrorCode)
    } catch {
      reportRendererGone(webContentsId, epoch)
      return fail('load_failed')
    }
  }

  function disable(reason: SwitchReason): CustomFrontendActionResult {
    const [mode, error] = safeMode
      ? (['disabled-by-safe-mode', 'safe_mode_disabled'] as const)
      : (['disabled-by-policy', 'managed_disabled'] as const)
    return state.mode === mode && reason !== 'startup'
      ? result(error)
      : switchDocument(reason, { mode, directory: null, lastErrorCode: error })
  }

  async function withEnabled(
    reason: EnableReason,
    action: Action
  ): Promise<CustomFrontendActionResult> {
    if (safeMode) {
      return disable(reason)
    }
    const managed = await Promise.resolve()
      .then(() => deps.isManaged())
      .catch(() => true)
    if (disposed) {
      return canceled()
    }
    return safeMode || managed !== false ? disable(reason) : action()
  }

  async function start(): Promise<CustomFrontendActionResult> {
    const destination = await readSavedFrontend(preferences, profileId)
    return live() ? switchDocument('startup', destination) : canceled()
  }

  async function choose(): Promise<CustomFrontendActionResult> {
    const directory = await deps.chooseDirectory()
    if (directory === null || !live()) {
      return canceled()
    }
    const proposed = await validateFrontendSource(directory)
    if (!proposed.ok) {
      return fail(proposed.errorCode)
    }
    if (
      !live() ||
      !(await deps.confirmTrust(proposed.approvedRealRoot)) ||
      !live() ||
      !(await deps.checkpoint({ reason: 'choose', force: false }))
    ) {
      return canceled()
    }
    const source = await validateFrontendSource(directory, proposed.approvedRealRoot)
    if (!live() || !source.ok) {
      deps.cancelCheckpoint?.()
      return source.ok ? canceled() : fail(source.errorCode)
    }
    try {
      await preferences.save(profileId, {
        approvedRealRoot: source.approvedRealRoot,
        approvedAt: clock.now(),
        version: 1
      })
    } catch {
      deps.cancelCheckpoint?.()
      return fail('persistence_failed')
    }
    return live() ? switchDocument('choose', source) : canceled()
  }

  async function reload(force: boolean): Promise<CustomFrontendActionResult> {
    const { directory } = state
    if (!directory) {
      return fail('invalid_directory')
    }
    const source = await validateFrontendSource(directory, directory)
    if (!source.ok) {
      return fail(source.errorCode, true)
    }
    if (state.mode === 'custom' && !(await deps.checkpoint({ reason: 'reload', force }))) {
      return canceled()
    }
    return live() ? switchDocument('reload', source) : canceled()
  }

  async function restore(force: boolean): Promise<CustomFrontendActionResult> {
    if (!(await checkpointFallback('restore', force)) || disposed) {
      return canceled()
    }
    const restored =
      safeMode || state.mode === 'disabled-by-policy'
        ? disable('restore')
        : switchDocument('restore', { mode: 'bundled', directory: null, lastErrorCode: null })
    try {
      await preferences.clear(profileId)
      return restored
    } catch {
      if (!disposed) {
        deps.warnPersistenceFailure()
      }
      return fail('persistence_failed')
    }
  }

  async function checkpointFallback(reason: 'restore' | 'safe-mode', force: boolean) {
    if (state.mode !== 'custom') {
      return true
    }
    const checkpoint = Promise.resolve().then(() => deps.checkpoint({ reason, force }))
    const saved = force ? await checkpoint.catch(() => false) : await checkpoint
    return saved || force
  }

  return {
    start: () =>
      transact(async () => (state.epoch === 0 ? withEnabled('startup', start) : result())),
    getState: () => ({ ...state }),
    getDocumentSnapshot: (id: number) => (!disposed && id === webContentsId ? snapshot() : null),
    isCurrentCustomDocument: isCurrent,
    isAuthorizedCustomDocumentUrl: (id: number, url: string) =>
      isCurrent(id, state.epoch) && isCustomFrontendEntryUrl(url),
    chooseAndApproveDirectory: () => transact(() => withEnabled('choose', choose)),
    reloadCustomFrontend: (force = false) =>
      transact(() => withEnabled('reload', () => reload(force))),
    restoreBundled: (force = false) => transact(() => restore(force)),
    async disableForSafeMode() {
      safeMode = true
      await checkpointFallback('safe-mode', true)
      return disposed ? canceled() : disable('safe-mode')
    },
    reportUnavailable(id: number, epoch: number): void {
      if (isCurrent(id, epoch)) {
        boot.stop()
        watcher?.dispose()
        watcher = undefined
        update({ mode: 'unavailable', directoryMissing: true, lastErrorCode: 'load_failed' })
      }
    },
    reportReady(id: number, epoch: number, url: string): void {
      if (isCurrent(id, epoch) && isCustomFrontendEntryUrl(url)) {
        boot.stop()
      }
    },
    reportLoadFailure(id: number, epoch: number, isMainFrame: boolean, errorCode: number): void {
      if (isMainFrame && errorCode !== -3) {
        // Chromium ERR_ABORTED
        reportRendererGone(id, epoch)
      }
    },
    reportRendererGone,
    dispose(): void {
      disposed = true
      watcher?.dispose()
      boot.stop()
      unsubscribeResume()
    }
  }
}

export type CustomFrontendController = ReturnType<typeof createCustomFrontendController>
