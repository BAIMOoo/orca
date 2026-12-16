import { protocol, session } from 'electron'
import { getProxySessionApplicationReadiness } from '../network/proxy-settings'
import { isAuthorizedFrontendRequest } from '../window/custom-frontend/frontend-document-state'
import { CONNECTOR_AVATAR_SCHEME } from '../../shared/connector-avatar-scheme'
import { MEDIA_PREVIEW_SCHEME } from '../../shared/file-preview/media-preview-scheme'
import { JIRA_IMAGE_SCHEME } from '../../shared/jira/jira-attachment-image'
import { installDocPreviewProtocolHandler } from '../browser/document-preview/doc-preview-protocol'

function installDefaultSessionRequestGuard(): void {
  const defaultSession = session.defaultSession
  defaultSession.webRequest.onBeforeRequest((details, callback) => {
    if (/^orca-ui:/i.test(details.url)) {
      callback(isAuthorizedFrontendRequest(details) ? {} : { cancel: true })
      return
    }
    const readiness = getProxySessionApplicationReadiness(defaultSession)
    const answer = (ready: boolean) => callback(ready ? {} : { cancel: true })
    if (typeof readiness === 'boolean') {
      answer(readiness)
    } else {
      void readiness.then(answer)
    }
  })
}

/** The protocol-scoped preview handlers, which must exist before any webview attaches. */
export function installPreviewProtocolHandlers(): void {
  installDefaultSessionRequestGuard()
  protocol.handle('orca-ui', async (request) => {
    const { handleCustomFrontendRequest } =
      await import('../window/custom-frontend/frontend-runtime')
    return handleCustomFrontendRequest(request)
  })
  protocol.handle(MEDIA_PREVIEW_SCHEME, async (request) => {
    const { handleMediaPreviewRequest } = await import('../media/media-preview-protocol')
    return handleMediaPreviewRequest(request)
  })
  protocol.handle(JIRA_IMAGE_SCHEME, async (request) => {
    const { handleJiraImageRequest } = await import('../jira/attachments/image-protocol')
    return handleJiraImageRequest(request)
  })
  protocol.handle(CONNECTOR_AVATAR_SCHEME, async (request) => {
    const { handleConnectorAvatarRequest } =
      await import('../connector-avatars/connector-avatar-protocol')
    return handleConnectorAvatarRequest(request)
  })
  installDocPreviewProtocolHandler()
}
