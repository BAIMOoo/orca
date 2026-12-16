import type { BrowserWindow } from 'electron'
import { isCrashReportReason } from '../../../shared/crash-reporting/crash-reporting'
import { mainProcessState as state } from '../../startup/main-process-state'
import { getWindowCloseInFlight } from '../renderer-relays/native-unload-coordinator'
import type { CustomFrontendController } from './frontend-controller'
import { confirmFrontendShortcutRestore } from './frontend-dialogs'
import {
  commitFrontendDocument,
  getFrontendDocument,
  isControlledFrontendNavigation,
  isCustomFrontendEntryUrl,
  markFrontendDocumentUnavailable
} from './frontend-document-state'

export function installFrontendWindowLifecycle(
  window: BrowserWindow,
  controller: CustomFrontendController,
  canRestore: () => boolean,
  onClosed: () => void
): void {
  const contents = window.webContents
  const id = contents.id
  let shortcutPromptOpen = false
  contents.on('did-frame-navigate', (_event, url, code, _status, isMainFrame) => {
    if (!isMainFrame) {
      return
    }
    commitFrontendDocument(id, url)
    const document = getFrontendDocument()
    if (code === 503 && document?.webContentsId === id && isCustomFrontendEntryUrl(url)) {
      markFrontendDocumentUnavailable(id)
      controller.reportUnavailable(id, document.epoch)
    }
  })
  contents.on('will-prevent-unload', (event) => {
    const document = getFrontendDocument()
    if (
      !state.isQuitting &&
      document?.expectedDocumentUrl &&
      isControlledFrontendNavigation(id, document.expectedDocumentUrl)
    ) {
      event.preventDefault()
    }
  })
  contents.on('did-fail-load', (_event, errorCode, _description, url, isMainFrame) => {
    const document = getFrontendDocument()
    if (!state.isQuitting && document?.webContentsId === id && isCustomFrontendEntryUrl(url)) {
      controller.reportLoadFailure(id, document.epoch, isMainFrame, errorCode)
    }
  })
  contents.on('render-process-gone', (_event, details) => {
    const document = getFrontendDocument()
    if (
      !state.isQuitting &&
      !getWindowCloseInFlight(contents) &&
      document?.webContentsId === id &&
      isCrashReportReason(details.reason)
    ) {
      controller.reportRendererGone(id, document.epoch, 'crashed')
    }
  })
  contents.on('before-input-event', (event, input) => {
    if (
      !canRestore() ||
      input.type !== 'keyDown' ||
      (input.code !== 'KeyR' && input.key.toLowerCase() !== 'r') ||
      !input.alt ||
      !input.shift ||
      (process.platform === 'darwin' ? !input.meta || input.control : !input.control || input.meta)
    ) {
      return
    }
    event.preventDefault()
    if (shortcutPromptOpen || input.isAutoRepeat) {
      return
    }
    shortcutPromptOpen = true
    void confirmFrontendShortcutRestore(window)
      .then((confirmed) => {
        if (confirmed && !window.isDestroyed() && canRestore()) {
          return controller.restoreBundled(true)
        }
        return undefined
      })
      .catch(console.error)
      .finally(() => {
        shortcutPromptOpen = false
      })
  })
  window.once('closed', onClosed)
}
