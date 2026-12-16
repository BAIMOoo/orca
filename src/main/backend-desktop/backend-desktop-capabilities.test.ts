import { EventEmitter } from 'node:events'
import type { WebContents, WebFrameMain } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isTrustedMainRendererSender } from '../ipc/renderer-requests/main-renderer-sender-trust'
import {
  clearFrontendDocument,
  commitFrontendDocument,
  isAuthorizedFrontendRequest,
  markFrontendDocumentUnavailable,
  publishFrontendDocument
} from '../window/custom-frontend/frontend-document-state'
import { installPrivilegedWindowNavigationPolicy } from '../window/security/privileged-window-navigation'
import { isRendererDocumentNavigation } from '../window/security/renderer-document-navigation'
import { admitBackendPortRequest, backendDocumentRole } from './backend-desktop-capabilities'

vi.mock('electron', () => ({
  app: { isPackaged: true, getPath: () => '', getVersion: () => '1.0.0' },
  BrowserWindow: { fromWebContents: () => ({}) },
  shell: { openExternal: async () => {} }
}))

const entry = 'orca-ui://app/index.html'
const token = '1487d126-d542-4284-b102-e36e4831344d'

function contents(id: number, url: string, type = 'window') {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Native boundary fixture supplies the window and main-frame fields used by these policies.
  return Object.assign(new EventEmitter(), {
    id,
    getURL: () => url,
    getType: () => type,
    isDestroyed: () => false,
    mainFrame: { url, parent: null },
    setWindowOpenHandler: () => {}
  }) as unknown as WebContents & EventEmitter
}

afterEach(() => clearFrontendDocument(17))

describe('custom frontend document authority', () => {
  it('admits the committed main window and rejects other windows, frames, URLs and redirects', () => {
    const main = contents(17, `${entry}?build=2#settings`)
    publishFrontendDocument(
      {
        webContentsId: 17,
        mode: 'custom',
        epoch: 2,
        expectedDocumentUrl: entry,
        approvedRealRoot: 'approved-build'
      },
      true
    )

    expect(backendDocumentRole(main)).toBeNull()
    commitFrontendDocument(17, main.getURL())
    expect(backendDocumentRole(main)).toBe('main')
    expect(isTrustedMainRendererSender(main, 17)).toBe(true)
    expect(isRendererDocumentNavigation(main.getURL(), `${entry}#next`, main)).toBe(true)
    expect(
      admitBackendPortRequest({ sender: main, senderFrame: main.mainFrame }, token, 'demand').role
    ).toBe('main')

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: A distinct frame with the same URL must still be denied.
    const child = { url: main.getURL(), parent: main.mainFrame } as WebFrameMain
    expect(() =>
      admitBackendPortRequest({ sender: main, senderFrame: child }, token, 'demand')
    ).toThrow('This document cannot connect to Orca.')
    expect(backendDocumentRole(contents(18, entry))).toBeNull()
    expect(backendDocumentRole(contents(17, entry, 'webview'))).toBeNull()
    for (const foreign of [
      'orca-ui://example/index.html',
      'orca-ui://app/__orca_rescue/restore',
      'orca-ui://app:8080/index.html',
      'orca-ui://name@app/index.html',
      'orca-ui://app/%69ndex.html'
    ]) {
      expect(backendDocumentRole(contents(17, foreign))).toBeNull()
      expect(isRendererDocumentNavigation(main.getURL(), foreign, main)).toBe(false)
    }

    installPrivilegedWindowNavigationPolicy(main)
    let prevented = false
    main.emit('will-redirect', {
      url: 'https://example.com/',
      isMainFrame: true,
      preventDefault() {
        prevented = true
      }
    })
    expect(prevented).toBe(true)
    markFrontendDocumentUnavailable(17)
    expect(backendDocumentRole(main)).toBeNull()
    expect(isTrustedMainRendererSender(main, 17)).toBe(false)
  })

  it('serves the entry only to the pinned window and keeps module worker requests scoped to its origin', () => {
    publishFrontendDocument(
      {
        webContentsId: 17,
        mode: 'custom',
        epoch: 1,
        expectedDocumentUrl: entry,
        approvedRealRoot: 'approved-build'
      },
      false
    )
    expect(
      isAuthorizedFrontendRequest({ url: entry, resourceType: 'mainFrame', webContentsId: 17 })
    ).toBe(true)
    expect(
      isAuthorizedFrontendRequest({ url: entry, resourceType: 'mainFrame', webContentsId: 18 })
    ).toBe(false)
    expect(
      isAuthorizedFrontendRequest({ url: entry, resourceType: 'subFrame', webContentsId: 17 })
    ).toBe(false)
    commitFrontendDocument(17, entry)
    const worker = { url: 'orca-ui://app/assets/worker.js', resourceType: 'script' as const }
    expect(isAuthorizedFrontendRequest({ ...worker, initiatorOrigin: 'orca-ui://app' })).toBe(true)
    expect(isAuthorizedFrontendRequest({ ...worker, initiatorOrigin: 'https://example.com' })).toBe(
      false
    )
    expect(
      isAuthorizedFrontendRequest({ ...worker, url: entry, initiatorOrigin: 'orca-ui://app' })
    ).toBe(false)
    markFrontendDocumentUnavailable(17)
    expect(isAuthorizedFrontendRequest({ ...worker, initiatorOrigin: 'orca-ui://app' })).toBe(false)
    expect(
      isAuthorizedFrontendRequest({ url: entry, resourceType: 'mainFrame', webContentsId: 17 })
    ).toBe(true)
  })
})
