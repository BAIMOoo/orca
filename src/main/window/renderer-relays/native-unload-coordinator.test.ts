import { BrowserWindow, ipcMain } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import {
  checkpointForFrontendSwitch,
  installNativeUnloadCoordinator
} from './native-unload-coordinator'

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  class FakeWebContents extends EventEmitter {
    mainFrame = { send: vi.fn<(channel: string, requestId: string) => void>() }
    isDestroyed = (): boolean => false
    isCrashed = (): boolean => false
  }
  class FakeBrowserWindow extends EventEmitter {
    webContents = new FakeWebContents()
  }
  return { BrowserWindow: FakeBrowserWindow, ipcMain: new EventEmitter() }
})

function startCheckpoint() {
  const window = new BrowserWindow()
  installNativeUnloadCoordinator(window)
  const contents = window.webContents
  return { contents, canSwitch: checkpointForFrontendSwitch(contents, false) }
}

afterEach(() => {
  vi.useRealTimers()
})

it('allows a frontend switch if the renderer dies during the checkpoint', async () => {
  const { contents, canSwitch } = startCheckpoint()
  contents.emit('render-process-gone')
  await expect(canSwitch).resolves.toBe(true)
})

it('allows a frontend switch if the renderer never acknowledges the checkpoint', async () => {
  vi.useFakeTimers()
  const { canSwitch } = startCheckpoint()
  await vi.runAllTimersAsync()
  await expect(canSwitch).resolves.toBe(true)
})

it('vetoes a frontend switch if the renderer reports a save failure', async () => {
  const { contents, canSwitch } = startCheckpoint()
  const frame = contents.mainFrame
  const requestId = vi.mocked(frame.send).mock.calls[0]?.[1]
  ipcMain.emit(
    'app:native-unload-prepared',
    { sender: contents, senderFrame: frame },
    { requestId, ok: false }
  )
  await expect(canSwitch).resolves.toBe(false)
})

it('vetoes a frontend switch if navigation replaces the document being checkpointed', async () => {
  const { contents, canSwitch } = startCheckpoint()
  contents.emit('did-frame-navigate', {}, 'file:///bundled/index.html', 200, 'OK', true)
  await expect(canSwitch).resolves.toBe(false)
})
