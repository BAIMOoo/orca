import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { expect, it, vi } from 'vitest'
import {
  clearFrontendDocument,
  commitFrontendDocument,
  publishFrontendDocument
} from '../window/custom-frontend/frontend-document-state'
import { registerChatMarginsHandlers } from './register-chat-margins-handlers'

type Invoke = (event: IpcMainInvokeEvent, payload: unknown) => Promise<unknown>

const native = vi.hoisted(() => ({
  dir: '',
  handlers: new Map<string, Invoke>()
}))
vi.mock('electron', () => ({
  app: { isPackaged: true, getPath: () => native.dir, once: () => {} },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: { handle: (channel: string, handler: Invoke) => native.handlers.set(channel, handler) }
}))
vi.mock('../orca-profiles/profile-storage-paths', () => ({
  getProfileUserDataPath: () => native.dir
}))
// Invalid requests never enter storage, history or model services.
vi.mock('./chat-margins-memo-store', () => ({ ChatMarginsMemoStore: class {} }))
vi.mock('./chat-margins-brief-service', () => ({ ChatMarginsBriefService: class {} }))
vi.mock('./chat-margins-brief-models', () => ({}))
vi.mock('./chat-margins-local-journal', () => ({}))
vi.mock('./chat-margins-remote-history', () => ({}))

function sender(
  id: number,
  url: string,
  mode: 'main' | 'subframe' | 'webview' = 'main'
): IpcMainInvokeEvent {
  const frame = { url }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Electron fixture supplies the frame and sender fields consumed by the IPC gate.
  return {
    sender: {
      id,
      mainFrame: frame,
      isDestroyed: () => false,
      getType: () => (mode === 'webview' ? 'webview' : 'window'),
      getURL: () => url
    },
    senderFrame: mode === 'subframe' ? { url } : frame
  } as unknown as IpcMainInvokeEvent
}

it('admits chat-margin IPC only from the authorised custom main frame', async () => {
  native.dir = await mkdtemp(join(tmpdir(), 'orca-chat-margins-frontend-'))
  const url = 'orca-ui://app/index.html'
  try {
    const unused = () => {
      throw new Error('Invalid input must stop before accessing session state')
    }
    registerChatMarginsHandlers(unused, { openAgentSessionRecordStore: unused })
    const memo = native.handlers.get('chatMargins:getMemo')!
    await expect(memo(sender(17, url), null)).rejects.toThrow(
      'Chat margins require an Orca desktop window'
    )
    publishFrontendDocument(
      {
        webContentsId: 17,
        mode: 'custom',
        epoch: 1,
        expectedDocumentUrl: url,
        approvedRealRoot: native.dir
      },
      false
    )
    commitFrontendDocument(17, url)
    await expect(memo(sender(17, `${url}#chat`), null)).rejects.toMatchObject({ name: 'ZodError' })
    for (const event of [
      sender(18, url),
      sender(17, url, 'subframe'),
      sender(17, url, 'webview'),
      sender(17, 'orca-ui://app/__orca_rescue/restore')
    ]) {
      await expect(memo(event, null)).rejects.toThrow('Chat margins require an Orca desktop window')
    }
  } finally {
    clearFrontendDocument(17)
    await rm(native.dir, { recursive: true, force: true })
  }
})
