import { shell, type WebContents } from 'electron'
import { normalizeExternalBrowserUrl } from '../../../shared/browser/navigation/browser-url'
import { isRendererDocumentNavigation } from './renderer-document-navigation'
import {
  CUSTOM_FRONTEND_RESCUE_RESTORE_URL,
  CUSTOM_FRONTEND_RESCUE_RETRY_URL,
  getFrontendDocument,
  isCustomFrontendEntryUrl
} from '../custom-frontend/frontend-document-state'

// Allow only Orca's plain support address (no query string, headers, or other recipients).
const ALLOWED_PRIVILEGED_MAILTO_URLS = new Set(['mailto:help@stably.ai'])

export function normalizePrivilegedExternalUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim()
  if (ALLOWED_PRIVILEGED_MAILTO_URLS.has(trimmed.toLowerCase())) {
    return trimmed
  }
  return normalizeExternalBrowserUrl(rawUrl)
}

/** Keep remote documents from inheriting an Orca window's privileged preload. */
export function installPrivilegedWindowNavigationPolicy(contents: WebContents): void {
  contents.setWindowOpenHandler(({ url }) => {
    const externalUrl = normalizePrivilegedExternalUrl(url)
    if (externalUrl) {
      void shell.openExternal(externalUrl)
    }
    return { action: 'deny' }
  })

  contents.on('will-navigate', (event, url) => {
    // Allow own-document reloads or lazy-chunk recovery silently fails without an unload-prevented signal.
    const currentUrl = contents.getURL()
    const document = getFrontendDocument()
    if (
      document?.webContentsId === contents.id &&
      document.mode === 'unavailable' &&
      (!event.initiator || event.initiator === contents.mainFrame) &&
      isCustomFrontendEntryUrl(currentUrl) &&
      (url === CUSTOM_FRONTEND_RESCUE_RETRY_URL || url === CUSTOM_FRONTEND_RESCUE_RESTORE_URL)
    ) {
      event.preventDefault()
      void import('../custom-frontend/frontend-runtime')
        .then(({ handleFrontendRescueNavigation }) =>
          handleFrontendRescueNavigation(contents, document.epoch, url)
        )
        .catch(console.error)
      return
    }
    if (isRendererDocumentNavigation(currentUrl, url, contents)) {
      return
    }
    const externalUrl = normalizePrivilegedExternalUrl(url)
    if (externalUrl) {
      void shell.openExternal(externalUrl)
    }
    event.preventDefault()
  })
  contents.on('will-redirect', (event) => {
    if (
      event.isMainFrame &&
      !isRendererDocumentNavigation(contents.getURL(), event.url, contents)
    ) {
      event.preventDefault()
    }
  })
  contents.on('will-frame-navigate', (event) => {
    if (
      (!event.isMainFrame || (event.initiator && event.initiator !== contents.mainFrame)) &&
      /^orca-ui:/i.test(event.url)
    ) {
      event.preventDefault()
    }
  })
}
