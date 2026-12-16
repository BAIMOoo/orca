import { BrowserWindow } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import { createCustomFrontendController } from './frontend-controller'
import { confirmFrontendShortcutRestore } from './frontend-dialogs'
import { installFrontendWindowLifecycle } from './frontend-window-lifecycle'

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  class FakeBrowserWindow extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), { id: 1 })
  }
  return { BrowserWindow: FakeBrowserWindow }
})

vi.mock('../../startup/main-process-state', () => ({ mainProcessState: { isQuitting: false } }))
vi.mock('./frontend-dialogs', () => ({
  confirmFrontendShortcutRestore: vi.fn(async () => false)
}))

const originalPlatform = process.platform

afterEach(() => {
  Object.defineProperty(process, 'platform', { value: originalPlatform })
  vi.mocked(confirmFrontendShortcutRestore).mockClear()
})

it.each([
  ['darwin', '‰', 'KeyR', true, false, true, 1],
  ['win32', 'Process', 'KeyR', false, true, true, 1],
  ['linux', 'Process', 'KeyR', false, true, true, 1],
  ['win32', 'Process', 'KeyT', false, true, true, 0],
  ['darwin', '‰', 'KeyR', true, false, false, 0]
] as const)(
  'matches the recovery chord on %s with key %s and code %s (meta %s, control %s, shift %s)',
  (platform, key, code, meta, control, shift, expectedPrompts) => {
    Object.defineProperty(process, 'platform', { value: platform })
    const window = new BrowserWindow()
    const controller = createCustomFrontendController({
      webContentsId: window.webContents.id,
      profileId: 'test',
      preferences: { read: async () => null, save: async () => {}, clear: async () => {} },
      safeModeDisabled: false,
      isManaged: () => false,
      chooseDirectory: async () => null,
      confirmTrust: async () => false,
      checkpoint: async () => true,
      navigate: () => {},
      promptRecovery: async () => null,
      warnPersistenceFailure: () => {},
      quit: () => {},
      onStateChanged: () => {},
      onResume: () => () => {}
    })
    installFrontendWindowLifecycle(window, controller, () => true, controller.dispose)
    const preventDefault = vi.fn()

    window.webContents.emit(
      'before-input-event',
      { preventDefault },
      { type: 'keyDown', key, code, meta, control, shift, alt: true, isAutoRepeat: false }
    )

    expect(preventDefault).toHaveBeenCalledTimes(expectedPrompts)
    expect(confirmFrontendShortcutRestore).toHaveBeenCalledTimes(expectedPrompts)
  }
)
