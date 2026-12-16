import type { CustomFrontendPreferences } from './frontend-preferences'
import type { watchCustomFrontend } from './frontend-watch'

export {
  CUSTOM_FRONTEND_ENTRY_URL,
  CUSTOM_FRONTEND_ORIGIN,
  CUSTOM_FRONTEND_RESCUE_RETRY_URL,
  CUSTOM_FRONTEND_RESCUE_RESTORE_URL,
  DISABLE_CUSTOM_FRONTEND_FLAG,
  isCustomFrontendEntryUrl,
  isDisableCustomFrontendArgv
} from './frontend-document-state'

export const CUSTOM_FRONTEND_SCHEME = 'orca-ui'
export const CUSTOM_FRONTEND_HOST = 'app'

export const CUSTOM_FRONTEND_IPC = Object.freeze({
  getState: 'app:custom-frontend:get-state',
  chooseDirectory: 'app:custom-frontend:choose-directory',
  reload: 'app:custom-frontend:reload',
  restoreBundled: 'app:custom-frontend:restore-bundled',
  reportReady: 'app:custom-frontend:report-ready',
  stateChanged: 'app:custom-frontend:state-changed'
} as const)

export type CustomFrontendMode =
  | 'bundled'
  | 'custom'
  | 'unavailable'
  | 'disabled-by-policy'
  | 'disabled-by-safe-mode'

export type CustomFrontendPublicState = {
  supported: boolean
  mode: CustomFrontendMode
  directory: string | null
  updateAvailable: boolean
  directoryMissing: boolean
  lastErrorCode:
    | 'invalid_directory'
    | 'missing_index_html'
    | 'untrusted_location'
    | 'realpath_changed'
    | 'persistence_failed'
    | 'load_failed'
    | 'boot_timeout'
    | 'managed_disabled'
    | 'safe_mode_disabled'
    | null
  epoch: number
}

export type CustomFrontendActionResult = {
  ok: boolean
  canceled?: boolean
  errorCode?: CustomFrontendPublicState['lastErrorCode']
  state: CustomFrontendPublicState
}

export const INITIAL_CUSTOM_FRONTEND_STATE: Readonly<CustomFrontendPublicState> = Object.freeze({
  supported: true,
  mode: 'bundled',
  directory: null,
  updateAvailable: false,
  directoryMissing: false,
  lastErrorCode: null,
  epoch: 0
})

export type CustomFrontendDocumentSnapshot = {
  readonly mode: CustomFrontendMode
  readonly epoch: number
  readonly expectedDocumentUrl: string | null
  readonly approvedRealRoot: string | null
}

export type CustomFrontendPreferenceRecord = {
  approvedRealRoot: string
  approvedAt: number
  version: 1
}

export type CustomFrontendErrorCode = NonNullable<CustomFrontendPublicState['lastErrorCode']>
export type CustomFrontendRecoveryReason = 'boot_timeout' | 'load_failed' | 'crashed'
export type CustomFrontendSwitchReason = 'startup' | 'choose' | 'reload' | 'restore' | 'safe-mode'

export type CustomFrontendControllerDependencies = {
  webContentsId: number
  profileId: string
  bundledDocumentUrl?: string
  preferences: CustomFrontendPreferences
  safeModeDisabled: boolean
  isManaged(): boolean | Promise<boolean>
  chooseDirectory(): Promise<string | null>
  confirmTrust(approvedRealRoot: string): Promise<boolean>
  checkpoint(options: { reason: CustomFrontendSwitchReason; force: boolean }): Promise<boolean>
  cancelCheckpoint?(): void
  // Dispatch synchronously. The completion promise may outlive the transaction.
  navigate(
    snapshot: CustomFrontendDocumentSnapshot,
    reason: CustomFrontendSwitchReason
  ): void | Promise<void>
  promptRecovery(reason: CustomFrontendRecoveryReason): Promise<'restore' | 'retry' | 'quit' | null>
  warnPersistenceFailure(): void
  quit(): void
  onStateChanged(state: CustomFrontendPublicState): void
  onResume(listener: () => void): () => void
  clock?: { now(): number; schedule(listener: () => void, delayMs: number): () => void }
  watch?: typeof watchCustomFrontend
}
