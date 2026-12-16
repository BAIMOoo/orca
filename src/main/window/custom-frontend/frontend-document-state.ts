import type { CustomFrontendDocumentSnapshot } from './types'

export const CUSTOM_FRONTEND_ORIGIN = 'orca-ui://app'
export const CUSTOM_FRONTEND_ENTRY_URL = `${CUSTOM_FRONTEND_ORIGIN}/index.html`
export const CUSTOM_FRONTEND_RESCUE_RETRY_URL = 'orca-ui://app/__orca_rescue/retry'
export const CUSTOM_FRONTEND_RESCUE_RESTORE_URL = 'orca-ui://app/__orca_rescue/restore'
export const DISABLE_CUSTOM_FRONTEND_FLAG = '--disable-custom-frontend'

type Document = Readonly<CustomFrontendDocumentSnapshot & { webContentsId: number }>

let snapshot: Document | null = null
let switchingToTargetUrl: Document | null = null
let committedEpoch: number | null = null
let safeModeDisabled = false

export function isDisableCustomFrontendArgv(
  argv: readonly string[],
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const end = argv.indexOf('--')
  return (
    env.ORCA_DISABLE_CUSTOM_FRONTEND === '1' ||
    (end === -1 ? argv : argv.slice(0, end)).includes(DISABLE_CUSTOM_FRONTEND_FLAG)
  )
}

export function latchCustomFrontendSafeMode(): void {
  safeModeDisabled = true
}

export function isCustomFrontendSafeMode(): boolean {
  return safeModeDisabled
}

export function isCustomFrontendEntryUrl(url: string): boolean {
  return url.split(/[?#]/, 1)[0] === CUSTOM_FRONTEND_ENTRY_URL
}

export function getFrontendDocument(): Document | null {
  return snapshot
}

export function publishFrontendDocument(document: Document, controlled: boolean): Document {
  snapshot = Object.freeze({ ...document })
  committedEpoch = null
  switchingToTargetUrl = controlled ? snapshot : null
  return snapshot
}

export function markFrontendDocumentUnavailable(webContentsId: number): void {
  if (snapshot?.webContentsId === webContentsId) {
    snapshot = Object.freeze({ ...snapshot, mode: 'unavailable', approvedRealRoot: null })
  }
}

export function clearFrontendDocument(webContentsId: number): void {
  if (snapshot?.webContentsId === webContentsId) {
    snapshot = null
    switchingToTargetUrl = null
    committedEpoch = null
  }
}

export function matchesFrontendDocument(url: string, expected: string | null): boolean {
  return expected !== null && url.split(/[?#]/, 1)[0] === expected.split(/[?#]/, 1)[0]
}

export function commitFrontendDocument(webContentsId: number, url: string): void {
  if (snapshot?.webContentsId === webContentsId) {
    committedEpoch = matchesFrontendDocument(url, snapshot.expectedDocumentUrl)
      ? snapshot.epoch
      : null
  }
}

export function isAuthorizedCustomFrontendDocument(contents: { id: number }, url: string): boolean {
  return (
    !safeModeDisabled &&
    snapshot?.mode === 'custom' &&
    snapshot.webContentsId === contents.id &&
    snapshot.epoch === committedEpoch &&
    isCustomFrontendEntryUrl(url)
  )
}

export function isAuthorizedFrontendRequest(
  details: Pick<
    Electron.OnBeforeRequestListenerDetails,
    'url' | 'webContentsId' | 'resourceType' | 'initiatorOrigin'
  > & { frame?: Pick<Electron.WebFrameMain, 'parent' | 'url'> | null }
): boolean {
  if (safeModeDisabled || snapshot?.expectedDocumentUrl !== CUSTOM_FRONTEND_ENTRY_URL) {
    return false
  }
  const owned = details.webContentsId === snapshot.webContentsId
  if (details.resourceType === 'mainFrame') {
    return owned && isCustomFrontendEntryUrl(details.url)
  }
  if (
    snapshot.mode !== 'custom' ||
    snapshot.epoch !== committedEpoch ||
    details.resourceType === 'subFrame' ||
    isCustomFrontendEntryUrl(details.url)
  ) {
    return false
  }
  if (owned) {
    return details.frame?.parent === null && isCustomFrontendEntryUrl(details.frame.url)
  }
  // Chromium's worker requests carry the initiator origin but have no WebContents or frame.
  return (
    details.webContentsId === undefined &&
    !details.frame &&
    details.initiatorOrigin === CUSTOM_FRONTEND_ORIGIN
  )
}

export function isControlledFrontendNavigation(webContentsId: number, url: string): boolean {
  return (
    switchingToTargetUrl?.webContentsId === webContentsId &&
    matchesFrontendDocument(url, switchingToTargetUrl.expectedDocumentUrl)
  )
}

export function consumeControlledFrontendPtyPreservation(contents: {
  id: number
  getURL(): string
}): boolean {
  if (
    switchingToTargetUrl?.epoch !== committedEpoch ||
    !isControlledFrontendNavigation(contents.id, contents.getURL())
  ) {
    return false
  }
  switchingToTargetUrl = null
  return true
}

export function endControlledFrontendNavigation(document: Document): void {
  if (switchingToTargetUrl === document) {
    switchingToTargetUrl = null
  }
}
