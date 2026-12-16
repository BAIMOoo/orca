import type { BrowserWindow, WebContents } from 'electron'
import {
  hasSystemMediaAccess,
  requestSystemMediaAccess
} from '../../browser/site-settings/permissions/browser-media-access'
import { isPluginFramePermissionRequest } from '../security/host-frame-permission-policy'
import { isAuthorizedCustomFrontendDocument } from './frontend-document-state'

export function installMainWindowPermissions(mainWindow: BrowserWindow): void {
  const allowedPermissions = new Set(['media', 'fullscreen', 'pointerLock'])
  const admitsFrontendPermission = (
    contents: WebContents | null,
    url: string,
    mainFrame: boolean
  ): boolean => {
    const isCustom = /^orca-ui:/i.test(url) || (contents && /^orca-ui:/i.test(contents.getURL()))
    return (
      !isCustom ||
      (mainFrame && contents !== null && isAuthorizedCustomFrontendDocument(contents, url))
    )
  }
  mainWindow.webContents.session.setPermissionRequestHandler(
    (webContents, permission, callback, details) => {
      // Plugin srcdoc frames share this session but never the app's trust.
      if (
        isPluginFramePermissionRequest(details) ||
        !admitsFrontendPermission(webContents, details.requestingUrl, details.isMainFrame)
      ) {
        callback(false)
        return
      }
      if (permission === 'media') {
        void requestSystemMediaAccess(details).then(callback, (error: unknown) => {
          console.error('[permissions] Failed to request media access:', error)
          callback(false)
        })
        return
      }
      callback(allowedPermissions.has(permission))
    }
  )
  mainWindow.webContents.session.setPermissionCheckHandler(
    (webContents, permission, _origin, details) => {
      if (
        !admitsFrontendPermission(
          webContents,
          details.requestingUrl ?? _origin,
          details.isMainFrame
        )
      ) {
        return false
      }
      // Electron's typings omit 'local-fonts', which Chromium checks before queryLocalFonts().
      const permissionName: string = permission
      // Only the app frame's font picker may list fonts; not subframes or other default-session pages.
      if (permissionName === 'local-fonts') {
        return webContents?.id === mainWindow.webContents.id && details.isMainFrame === true
      }
      if (permission !== 'media') {
        return allowedPermissions.has(permission)
      }
      return hasSystemMediaAccess(details?.mediaType)
    }
  )
}
