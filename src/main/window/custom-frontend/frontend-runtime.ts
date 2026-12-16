import { powerMonitor, type BrowserWindow, type WebContents } from 'electron'
import { rebuildAppMenu } from '../../menu/register-app-menu'
import {
  isDeviceManaged,
  isManagedPolicyInitialized,
  initializeManagedPolicy
} from '../../orca-profiles/managed-policy/managed-policy-state'
import { getCanonicalUserDataPath } from '../../persistence/loading-store/user-data-path'
import { mainProcessState as state } from '../../startup/main-process-state'
import { quitFromUserCommand } from '../../startup/main-window/main-window-actions'
import { getBundledMainWindowUrl, loadMainWindow } from '../createMainWindow'
import type { MainWindowLoadObserver } from '../main-window/main-window-contracts'
import {
  cancelFrontendSwitchCheckpoint,
  checkpointForFrontendSwitch
} from '../renderer-relays/native-unload-coordinator'
import { serveActiveFrontendRequest } from './frontend-assets'
import {
  createCustomFrontendController,
  type CustomFrontendController
} from './frontend-controller'
import {
  CUSTOM_FRONTEND_ENTRY_URL,
  clearFrontendDocument,
  endControlledFrontendNavigation,
  getFrontendDocument,
  isCustomFrontendEntryUrl,
  isCustomFrontendSafeMode,
  latchCustomFrontendSafeMode,
  publishFrontendDocument
} from './frontend-document-state'
import { installFrontendWindowLifecycle } from './frontend-window-lifecycle'
import { getRescueActionForUrl } from './frontend-pages'
import { createCustomFrontendPreferences } from './frontend-preferences'
import {
  confirmFrontendTrust,
  pickFrontendDirectory,
  promptFrontendRecovery,
  showInvalidFrontendDirectory,
  warnFrontendPersistenceFailure
} from './frontend-dialogs'
import {
  CUSTOM_FRONTEND_IPC,
  INITIAL_CUSTOM_FRONTEND_STATE,
  type CustomFrontendActionResult,
  type CustomFrontendPublicState
} from './types'

let active: { window: BrowserWindow; controller: CustomFrontendController } | null = null
let lastState: CustomFrontendPublicState = INITIAL_CUSTOM_FRONTEND_STATE
let preferences: ReturnType<typeof createCustomFrontendPreferences> | undefined
let policyInitialization: Promise<unknown> | undefined
let windowlessRestore: Promise<void> | undefined
const restoredProfiles = new Set<string>()

function profileId(): string {
  const id = state.activeOrcaProfile?.profile.id
  if (!id) {
    throw new Error('Custom frontend requires an active profile')
  }
  return id
}

function getPreferences() {
  if (preferences) {
    return preferences
  }
  const storage = createCustomFrontendPreferences(getCanonicalUserDataPath())
  preferences = {
    read: (id) => (restoredProfiles.has(id) ? Promise.resolve(null) : storage.read(id)),
    async save(id, approval) {
      await storage.save(id, approval)
      restoredProfiles.delete(id)
    },
    clear: storage.clear
  }
  return preferences
}

function currentController(window = state.mainWindow) {
  return active &&
    window === active.window &&
    !window.isDestroyed() &&
    !window.webContents.isDestroyed()
    ? active.controller
    : null
}

export function getCustomFrontendState(): CustomFrontendPublicState {
  return isCustomFrontendSafeMode()
    ? {
        ...lastState,
        mode: 'disabled-by-safe-mode',
        directory: null,
        updateAvailable: false,
        directoryMissing: false,
        lastErrorCode: 'safe_mode_disabled'
      }
    : { ...lastState }
}

export async function attachCustomFrontend(
  window: BrowserWindow,
  observer?: MainWindowLoadObserver
): Promise<void> {
  if (!isManagedPolicyInitialized()) {
    await (policyInitialization ??= initializeManagedPolicy().catch(() => {}))
  }
  await windowlessRestore?.catch(() => {})
  if (window.isDestroyed() || window !== state.mainWindow || state.isQuitting) {
    observer?.onError?.(new Error('Main window closed before the frontend loaded'))
    return
  }

  const contents = window.webContents
  const id = contents.id
  const profile = profileId()
  let dispatched = false
  let recoveryPrompt: AbortController | undefined
  const controller = createCustomFrontendController({
    webContentsId: id,
    profileId: profile,
    bundledDocumentUrl: getBundledMainWindowUrl(),
    preferences: getPreferences(),
    safeModeDisabled: isCustomFrontendSafeMode(),
    isManaged: () => !isManagedPolicyInitialized() || isDeviceManaged(),
    chooseDirectory: () => pickFrontendDirectory(window),
    confirmTrust: (directory) => confirmFrontendTrust(window, directory),
    checkpoint: ({ force }) => checkpointForFrontendSwitch(contents, force),
    cancelCheckpoint: () => cancelFrontendSwitchCheckpoint(contents),
    navigate(document, reason) {
      if (reason === 'restore') {
        restoredProfiles.add(profile)
      }
      const firstLoad = !dispatched
      const expectedDocumentUrl =
        document.mode === 'unavailable' && controller.getState().directory
          ? CUSTOM_FRONTEND_ENTRY_URL
          : document.expectedDocumentUrl
      const target = publishFrontendDocument(
        { ...document, expectedDocumentUrl, webContentsId: id },
        !firstLoad
      )
      dispatched = true
      recoveryPrompt?.abort()
      const settle = () => endControlledFrontendNavigation(target)
      loadMainWindow(
        window,
        {
          onLoaded: () => {
            settle()
            if (firstLoad) {
              observer?.onLoaded?.()
            }
          },
          onError: (error) => {
            settle()
            cancelFrontendSwitchCheckpoint(contents)
            if (firstLoad) {
              observer?.onError?.(error)
            }
            if (
              expectedDocumentUrl === CUSTOM_FRONTEND_ENTRY_URL &&
              !/ERR_ABORTED/.test(error.message) &&
              !state.isQuitting
            ) {
              controller.reportRendererGone(id, document.epoch, 'load_failed')
            }
          }
        },
        expectedDocumentUrl === CUSTOM_FRONTEND_ENTRY_URL ? CUSTOM_FRONTEND_ENTRY_URL : undefined
      )
    },
    promptRecovery(reason) {
      recoveryPrompt = new AbortController()
      return promptFrontendRecovery(
        window,
        reason,
        controller.getState().directory ?? '',
        recoveryPrompt.signal
      )
    },
    warnPersistenceFailure: () => void warnFrontendPersistenceFailure(window).catch(console.error),
    quit: quitFromUserCommand,
    onStateChanged(next) {
      lastState = next
      rebuildAppMenu()
      if (!contents.isDestroyed() && contents.getURL() !== '') {
        contents.send(CUSTOM_FRONTEND_IPC.stateChanged, getCustomFrontendState())
      }
    },
    onResume(listener) {
      powerMonitor.on('resume', listener)
      return () => {
        powerMonitor.off('resume', listener)
      }
    }
  })
  active = { window, controller }
  installFrontendWindowLifecycle(window, controller, canRestoreBundledFrontend, () => {
    controller.dispose()
    recoveryPrompt?.abort()
    clearFrontendDocument(id)
    if (active?.window === window) {
      active = null
      rebuildAppMenu()
    }
  })
  await controller.start()
  if (!dispatched && !window.isDestroyed()) {
    loadMainWindow(window, observer)
  }
}

export type FrontendAction = 'chooseDirectory' | 'reload' | 'restoreBundled'

export function canRestoreBundledFrontend(): boolean {
  const { mode } = getCustomFrontendState()
  return mode === 'custom' || mode === 'unavailable'
}

export async function runCustomFrontendAction(
  action: FrontendAction,
  window = state.mainWindow
): Promise<CustomFrontendActionResult> {
  const controller = currentController(window)
  if (controller && window) {
    if (action === 'restoreBundled') {
      const document = getFrontendDocument()
      const force =
        window.webContents.isCrashed() ||
        document?.mode === 'unavailable' ||
        controller.getState().lastErrorCode === 'boot_timeout'
      return controller.restoreBundled(force)
    }
    if (action === 'reload') {
      return controller.reloadCustomFrontend()
    }
    const result = await controller.chooseAndApproveDirectory()
    if (
      result.errorCode &&
      [
        'invalid_directory',
        'missing_index_html',
        'realpath_changed',
        'untrusted_location'
      ].includes(result.errorCode) &&
      currentController(window) === controller
    ) {
      await showInvalidFrontendDirectory(window)
    }
    return result
  }
  if (!window && action === 'restoreBundled' && canRestoreBundledFrontend()) {
    lastState = { ...INITIAL_CUSTOM_FRONTEND_STATE, epoch: lastState.epoch + 1 }
    rebuildAppMenu()
    const profile = profileId()
    restoredProfiles.add(profile)
    windowlessRestore = getPreferences().clear(profile)
    try {
      await windowlessRestore
    } catch {
      lastState = { ...lastState, lastErrorCode: 'persistence_failed' }
      void warnFrontendPersistenceFailure(null).catch(console.error)
      return { ok: false, errorCode: 'persistence_failed', state: getCustomFrontendState() }
    } finally {
      windowlessRestore = undefined
    }
    return { ok: true, state: getCustomFrontendState() }
  }
  return { ok: false, canceled: true, state: getCustomFrontendState() }
}

export async function disableForSafeMode(): Promise<void> {
  latchCustomFrontendSafeMode()
  await currentController()?.disableForSafeMode()
  rebuildAppMenu()
}

export function reportCustomFrontendReady(contents: WebContents, epoch: number, url: string): void {
  currentController()?.reportReady(contents.id, epoch, url)
}

export async function handleFrontendRescueNavigation(
  contents: WebContents,
  epoch: number,
  url: string
): Promise<void> {
  const action = getRescueActionForUrl(url)
  const document = getFrontendDocument()
  const controller = currentController()
  if (
    !controller ||
    !action ||
    document?.webContentsId !== contents.id ||
    document.epoch !== epoch ||
    document.mode !== 'unavailable' ||
    !isCustomFrontendEntryUrl(contents.getURL())
  ) {
    return
  }
  await (action === 'restore'
    ? controller.restoreBundled(true)
    : controller.reloadCustomFrontend(true))
}

export async function handleCustomFrontendRequest(request: Request): Promise<Response> {
  const document = getFrontendDocument()
  if (isCustomFrontendEntryUrl(request.url)) {
    await state.mainProcessI18nReady
  }
  return serveActiveFrontendRequest(request, document, lastState.directory)
}

export { createCustomFrontendMenu } from './frontend-menu'
