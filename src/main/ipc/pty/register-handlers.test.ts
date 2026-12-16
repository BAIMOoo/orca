import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import type { IPty } from 'node-pty'
import { expect, it, vi } from 'vitest'
import {
  clearPtyState,
  getLoadGeneration,
  ptyLoadGeneration,
  ptyProcesses
} from '../../providers/local-pty/local-pty-provider-state'
import {
  clearFrontendDocument,
  commitFrontendDocument,
  consumeControlledFrontendPtyPreservation,
  publishFrontendDocument
} from '../../window/custom-frontend/frontend-document-state'
import { registerRendererDocumentNavigation } from '../../window/security/renderer-document-navigation'
import { RuntimeGraphReloadLifecycle } from '../../runtime/session-graph/runtime-graph-reload-lifecycle'
import { registerPtyHandlers } from './register-handlers'

vi.mock('../../pty/process-retirement/posix-pty-process-groups', () => ({
  forceKillPosixPtyProcessGroupsSync: (_pid: number, kill: () => void) => kill()
}))

it('preserves a local PTY through switch, safe refresh and restore, then resumes ordinary sweeping', () => {
  const bundled = 'file:///bundled/index.html'
  const custom = 'orca-ui://app/index.html'
  let url = bundled
  let running = true
  const ptyId = 'local-controlled-switch-pty'
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The tracked process double only exposes the termination surface, with no OS process behind it.
  const process = {
    pid: 123,
    kill() {
      running = false
    }
  } as IPty
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Electron emitter fixture only exposes the navigation and delivery surface.
  const contents = Object.assign(new EventEmitter(), {
    id: 17,
    getURL: () => url,
    isLoadingMainFrame: () => false,
    isDestroyed: () => false,
    send: () => {}
  }) as unknown as WebContents & EventEmitter
  const graph = new RuntimeGraphReloadLifecycle({ timeoutMs: 15_000 })
  ptyProcesses.set(ptyId, process)
  ptyLoadGeneration.set(ptyId, getLoadGeneration())
  try {
    registerPtyHandlers(
      {
        webContents: contents,
        isDestroyed: () => false,
        isFocused: () => true,
        isVisible: () => true,
        isMinimized: () => false
      },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      {
        consumeControlledFrontendPtyPreservation: () =>
          consumeControlledFrontendPtyPreservation(contents)
      }
    )
    registerRendererDocumentNavigation(contents, () => {
      const revision = graph.begin(17)
      return () => {
        graph.settle(revision, 'cancelled')
      }
    })
    contents.emit('did-finish-load')
    for (const [index, target] of [custom, custom, bundled].entries()) {
      publishFrontendDocument(
        {
          webContentsId: 17,
          mode: target === custom ? 'custom' : 'bundled',
          epoch: index + 1,
          expectedDocumentUrl: target,
          approvedRealRoot: target === custom ? 'approved-build' : null
        },
        true
      )
      contents.emit('did-start-navigation', {}, target, false, true)
      expect(graph.getActiveRevision()).toBe(index + 1)
      url = target
      commitFrontendDocument(contents.id, url)
      contents.emit('did-frame-navigate', {}, url, 200, 'OK', true)
      contents.emit('did-finish-load')
      expect(running).toBe(true)
      expect(graph.settleActive('success')).toBe(true)
    }
    contents.emit('did-finish-load')
    expect(running).toBe(false)
  } finally {
    graph.settleActive('cancelled')
    clearFrontendDocument(contents.id)
    clearPtyState(ptyId)
  }
})
