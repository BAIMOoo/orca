// @vitest-environment happy-dom
import { createHash } from 'node:crypto'
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FORK_DURATION_EXIT_MS } from '@/components/fork-motion'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { BotPicturePicker } from '@/components/bots/BotPicturePicker'
import { MinimalSidebarPixelAvatar } from '@/components/minimal-sidebar/MinimalSidebarPixelAvatar'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { uploadBotAvatar, updateBot } from '@/lib/bot-catalog'
import type * as BotCatalog from '@/lib/bot-catalog'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { LazyPixelAvatarStudioHost } from './lazy-pixel-avatar-studio-host'
import PixelAvatarStudioHost from './PixelAvatarStudioHost'
import { readPixelAvatarLibraryFile } from './pixel-avatar-file-export'
import {
  createCustomAvatar,
  getBotPixelAvatarSource,
  getCustomAvatarLibrary,
  isLocallyTrackedPixelUpload,
  recordBotPixelAvatarSource
} from './pixel-avatar-library-store'

vi.mock('@/lib/bot-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof BotCatalog>()),
  uploadBotAvatar: vi.fn(),
  updateBot: vi.fn(),
  readBotAvatarPng: async () => 'cG5n'
}))

const bot = makeTestBot({ id: 'pixel-avatar-integration' })
const noOp = (): void => {}

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

function applyAnya(): void {
  fireEvent.click(screen.getByTestId('gallery-card-anya'))
  fireEvent.click(screen.getByRole('button', { name: 'Apply to current Bot' }))
}

function expectLosslessUpload(png: string): string {
  const bytes = Buffer.from(png, 'base64')
  expect(bytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  expect(bytes.toString('ascii', 12, 16)).toBe('IHDR')
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([576, 576])
  expect(bytes.byteLength).toBeLessThanOrEqual(65_536)
  return `upload:${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}`
}

it('applies-576-png-and-tracks-pixel-source', async () => {
  vi.mocked(uploadBotAvatar).mockResolvedValueOnce(bot)
  render(<PixelAvatarStudioHost bot={bot} onClose={noOp} />)
  applyAnya()

  await waitFor(() => expect(getBotPixelAvatarSource(bot.hostId, bot.id)).toBeDefined())
  const [target, png] = vi.mocked(uploadBotAvatar).mock.calls[0]!
  const avatarVersion = expectLosslessUpload(png)
  expect(target).toMatchObject({ id: bot.id, hostId: bot.hostId })
  expect(getBotPixelAvatarSource(bot.hostId, bot.id)).toMatchObject({
    kind: 'preset',
    sourceId: 'anya',
    gridSize: 12,
    avatarVersion
  })
})

it('passes the 576 PNG and its carousel position through the picker over a popover', async () => {
  const onUpload = vi.fn<(png: string, after: number) => void>()
  render(
    <Popover defaultOpen>
      <PopoverTrigger>Picture</PopoverTrigger>
      <PopoverContent>
        <BotPicturePicker
          bot={bot}
          value={{ kind: 'mascot', index: 4 }}
          custom={null}
          onChange={noOp}
          onUpload={onUpload}
        />
      </PopoverContent>
    </Popover>
  )
  fireEvent.click(screen.getByRole('button', { name: 'Pixel avatar' }))
  await screen.findByRole('dialog', { name: 'Pixel Avatar Studio' })
  applyAnya()

  await waitFor(() => expect(onUpload).toHaveBeenCalledTimes(1))
  const [png, after] = onUpload.mock.calls[0]!
  const avatarVersion = expectLosslessUpload(png)
  expect(after).toBe(4)
  expect(isLocallyTrackedPixelUpload(bot.hostId, bot.id, avatarVersion)).toBe(true)
  expect(isLocallyTrackedPixelUpload(bot.hostId, bot.id, bot.avatar)).toBe(false)
  expect(uploadBotAvatar).not.toHaveBeenCalled()
})

it('clears-pixelated-when-avatar-version-changes', async () => {
  const pixelBot = { ...bot, avatar: 'upload:123456789012abcd' }
  const photoBot = { ...bot, avatar: 'upload:other1234567890' }
  expect(
    recordBotPixelAvatarSource(bot.hostId, bot.id, {
      kind: 'preset',
      sourceId: 'anya',
      gridSize: 12,
      avatarVersion: pixelBot.avatar,
      updatedAt: 1
    }).ok
  ).toBe(true)
  const avatars = (current: typeof bot): React.JSX.Element => (
    <>
      <BotAvatar bot={current} />
      <MinimalSidebarPixelAvatar bot={current} botId={current.id} />
    </>
  )
  const { container, rerender } = render(avatars(pixelBot))
  const rendering = (): string[] =>
    Array.from(container.querySelectorAll('img'), (image) => image.style.imageRendering)

  await waitFor(() => expect(rendering()).toEqual(['pixelated', 'pixelated']))
  rerender(avatars(photoBot))
  await waitFor(() => expect(rendering()).toEqual(['', 'auto']))
  expect(isLocallyTrackedPixelUpload(bot.hostId, bot.id, photoBot.avatar)).toBe(false)
  expect(isLocallyTrackedPixelUpload('runtime:other', bot.id, pixelBot.avatar)).toBe(false)
})

it('resets-bot-avatar-to-default', async () => {
  const pixelBot = { ...bot, avatar: 'upload:123456789012abcd' }
  recordBotPixelAvatarSource(bot.hostId, bot.id, {
    kind: 'preset',
    sourceId: 'anya',
    gridSize: 12,
    avatarVersion: pixelBot.avatar,
    updatedAt: 1
  })
  vi.mocked(updateBot).mockResolvedValueOnce(bot)
  render(<PixelAvatarStudioHost bot={pixelBot} onClose={noOp} />)

  fireEvent.click(screen.getByRole('button', { name: 'Reset to default avatar' }))
  await waitFor(() => expect(getBotPixelAvatarSource(bot.hostId, bot.id)).toBeUndefined())
  expect(updateBot).toHaveBeenCalledWith(pixelBot, { avatar: null })
})

it('round-trips a failed draft along with the saved library', async () => {
  const pixels = Array.from({ length: 12 }, () => Array<string>(12).fill('#123456'))
  expect(createCustomAvatar({ name: 'Saved work', gridSize: 12, pixels }).ok).toBe(true)
  const saveDownloadedFile = vi.fn(async (_args: { content: string }) => ({ canceled: true }))
  vi.stubGlobal('api', { fs: { saveDownloadedFile } })
  const storage = window.localStorage
  const write = vi.spyOn(window, 'localStorage', 'get').mockReturnValue(
    new Proxy(storage, {
      get(target, property, receiver) {
        if (property === 'setItem') {
          return () => {
            throw new DOMException('Full', 'QuotaExceededError')
          }
        }
        return Reflect.get(target, property, receiver)
      }
    })
  )
  const { container } = render(<PixelAvatarStudioHost onClose={noOp} />)
  fireEvent.click(screen.getByTestId('gallery-card-anya'))
  fireEvent.click(screen.getByRole('button', { name: 'Remix in Editor' }))
  fireEvent.change(screen.getByLabelText('Artwork name'), { target: { value: 'Recovered Anya' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save to My Library' }))
  expect(getCustomAvatarLibrary().map((item) => item.name)).toEqual(['Saved work'])

  fireEvent.click(screen.getByTestId('pixel-write-failure-export-json'))
  const { content } = saveDownloadedFile.mock.calls[0]![0]
  expect(saveDownloadedFile).toHaveBeenCalledWith({
    suggestedName: 'orca-pixel-avatars.json',
    encoding: 'utf8',
    content
  })

  write.mockRestore()
  fireEvent.mouseDown(screen.getByTestId('studio-tab-library'), { button: 0, ctrlKey: false })
  const input = container.ownerDocument.querySelector('input[type=file][accept*="json"]')!
  const file = new File([content], 'backup.json', { type: 'application/json' })
  fireEvent.change(input, { target: { files: [file] } })
  await waitFor(() =>
    expect(getCustomAvatarLibrary().map((item) => item.name)).toEqual([
      'Saved work',
      'Recovered Anya'
    ])
  )
  expect(getCustomAvatarLibrary()[1]).toMatchObject({
    sourcePresetId: 'anya',
    gridSize: 12,
    pixels: expect.arrayContaining([expect.arrayContaining(['#f294ad'])])
  })
})

it('rejects-oversized-json-before-reading', async () => {
  const file = new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'large.json')
  const text = vi.spyOn(file, 'text')
  await expect(
    readPixelAvatarLibraryFile(file, { tooLarge: 'Too large', invalid: 'Invalid' })
  ).resolves.toEqual({ ok: false, error: 'validation_failed', message: 'Too large' })
  expect(text).not.toHaveBeenCalled()
})

it('preserves studio dialog exit presence on close and shortcuts synchronously under reduced motion', async () => {
  let reducedMotion = false
  const nativeMatchMedia = window.matchMedia.bind(window)
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    const result = nativeMatchMedia(query)
    if (query === '(prefers-reduced-motion: reduce)') {
      Object.defineProperty(result, 'matches', { get: () => reducedMotion })
    }
    return result
  })

  const view = render(
    <Popover defaultOpen>
      <PopoverTrigger>Picture</PopoverTrigger>
      <PopoverContent>
        <BotPicturePicker
          bot={bot}
          value={{ kind: 'mascot', index: 4 }}
          custom={null}
          onChange={noOp}
          onUpload={noOp}
        />
      </PopoverContent>
    </Popover>
  )

  expect(screen.queryByTestId('pixel-avatar-studio-presence')).toBeNull()
  const trigger = screen.getByRole('button', { name: 'Pixel avatar' })
  trigger.focus()
  fireEvent.click(trigger)
  await screen.findByRole('dialog', { name: 'Pixel Avatar Studio' })

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    fireEvent.click(screen.getByTestId('studio-footer-close-button'))
    expect(screen.getByTestId('pixel-avatar-studio-presence').getAttribute('data-fm-state')).toBe(
      'exiting'
    )

    act(() => {
      vi.advanceTimersByTime(FORK_DURATION_EXIT_MS - 1)
    })
    expect(screen.getByTestId('pixel-avatar-studio-presence')).toBeTruthy()

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(screen.queryByTestId('pixel-avatar-studio-presence')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  } finally {
    vi.useRealTimers()
  }
  view.unmount()

  reducedMotion = true
  render(
    <Popover defaultOpen>
      <PopoverTrigger>Picture</PopoverTrigger>
      <PopoverContent>
        <BotPicturePicker
          bot={bot}
          value={{ kind: 'mascot', index: 4 }}
          custom={null}
          onChange={noOp}
          onUpload={noOp}
        />
      </PopoverContent>
    </Popover>
  )
  const reducedTrigger = screen.getByRole('button', { name: 'Pixel avatar' })
  reducedTrigger.focus()
  fireEvent.click(reducedTrigger)
  await screen.findByRole('dialog', { name: 'Pixel Avatar Studio' })
  fireEvent.click(screen.getByTestId('studio-footer-close-button'))
  expect(screen.queryByTestId('pixel-avatar-studio-presence')).toBeNull()
  expect(document.activeElement).toBe(reducedTrigger)
})

function mockDialogPresenceAnimations(): void {
  const nativeGetComputedStyle = window.getComputedStyle.bind(window)
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
    const styles = nativeGetComputedStyle(el, pseudo)
    const slot = el.getAttribute?.('data-slot')
    if (slot !== 'dialog-content' && slot !== 'dialog-overlay') {
      return styles
    }
    return new Proxy(styles, {
      get(target, prop) {
        if (prop === 'animationName') {
          return el.getAttribute('data-state') === 'closed'
            ? 'orca-fm-fade-out'
            : 'orca-fm-modal-enter'
        }
        const value = Reflect.get(target, prop, target)
        return typeof value === 'function' ? value.bind(target) : value
      }
    })
  })
}

it('sidebar_exit_snapshot_frozen_and_new_bot_epoch_isolated', async () => {
  const botA = makeTestBot({ id: 'bot-a', name: 'Alpha Bot', avatar: 'upload:aaaa1111bbbb2222' })
  const botB = makeTestBot({ id: 'bot-b', name: 'Beta Bot', avatar: null })
  recordBotPixelAvatarSource(botA.hostId, botA.id, {
    kind: 'preset',
    sourceId: 'anya',
    gridSize: 12,
    avatarVersion: botA.avatar!,
    updatedAt: 1
  })
  mockDialogPresenceAnimations()

  function SidebarHarness(): React.JSX.Element {
    const [activeBot, setActiveBot] = useState<typeof botA | null>(null)
    const [menuBot, setMenuBot] = useState<typeof botA | null>(null)
    return (
      <div data-testid="sidebar-app-root">
        <div data-minimal-sidebar="">
          <div
            data-slot="context-menu-trigger"
            data-state={menuBot?.id === botA.id ? 'open' : 'closed'}
            data-testid="sidebar-bot-a-row"
          >
            <button type="button" className="orca-ms-bot-main" data-testid="sidebar-bot-a-btn">
              Alpha Bot
            </button>
          </div>
          <div
            data-slot="context-menu-trigger"
            data-state={menuBot?.id === botB.id ? 'open' : 'closed'}
            data-testid="sidebar-bot-b-row"
          >
            <button type="button" className="orca-ms-bot-main" data-testid="sidebar-bot-b-btn">
              Beta Bot
            </button>
          </div>
          <button type="button" data-testid="open-menu-a" onClick={() => setMenuBot(botA)}>
            Open menu A
          </button>
          <button type="button" data-testid="open-menu-b" onClick={() => setMenuBot(botB)}>
            Open menu B
          </button>
          {menuBot ? (
            <div role="menu" data-slot="context-menu-content">
              <button
                type="button"
                role="menuitem"
                data-testid="menu-change-avatar"
                onClick={() => {
                  setActiveBot(menuBot)
                  setMenuBot(null)
                }}
              >
                Change pixel avatar…
              </button>
            </div>
          ) : null}
          <LazyPixelAvatarStudioHost bot={activeBot} onClose={() => setActiveBot(null)} />
        </div>
      </div>
    )
  }

  render(<SidebarHarness />)

  // B3: Open via transient ContextMenu menuitem after right-clicking Bot A's sidebar row, close,
  // and verify focus returns directly to Bot A's stable row button (never disconnected menuitem).
  const botAButton = screen.getByTestId('sidebar-bot-a-btn')
  const botBButton = screen.getByTestId('sidebar-bot-b-btn')
  botAButton.focus()
  fireEvent.contextMenu(screen.getByTestId('sidebar-bot-a-row'))
  fireEvent.click(screen.getByTestId('open-menu-a'))
  const firstMenuItem = screen.getByTestId('menu-change-avatar')
  firstMenuItem.focus()
  fireEvent.click(firstMenuItem)

  const initialDialog = await screen.findByRole('dialog', { name: 'Pixel Avatar Studio' })
  expect(screen.queryByTestId('menu-change-avatar')).toBeNull()
  expect(initialDialog.textContent).toContain('Alpha Bot')

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    fireEvent.click(screen.getByTestId('studio-footer-close-button'))
    act(() => {
      vi.advanceTimersByTime(FORK_DURATION_EXIT_MS)
    })
    expect(screen.queryByTestId('pixel-avatar-studio-presence')).toBeNull()
    expect(document.activeElement).toBe(botAButton)
  } finally {
    vi.useRealTimers()
  }

  // Reopen Bot A via ContextMenu for full B1/B5/B6/B7 exit-freeze + Bot B epoch isolation check.
  fireEvent.contextMenu(screen.getByTestId('sidebar-bot-a-row'))
  fireEvent.click(screen.getByTestId('open-menu-a'))
  const menuItem = screen.getByTestId('menu-change-avatar')
  menuItem.focus()
  fireEvent.click(menuItem)

  const dialog = await screen.findByRole('dialog', { name: 'Pixel Avatar Studio' })
  expect(screen.queryByTestId('menu-change-avatar')).toBeNull()
  expect(dialog.textContent).toContain('Alpha Bot')
  expect(screen.getByTestId('studio-reset-default-button')).toHaveProperty('disabled', false)
  expect(screen.getByTestId('gallery-card-anya').getAttribute('data-active-bot')).toBe('true')

  // B7: Gallery category pills & 3 Studio tabs expose shared layoutId sliders.
  expect(
    screen.getByTestId('gallery-category-all').querySelector('[data-slot="fork-motion-slider"]')
  ).not.toBeNull()
  fireEvent.click(screen.getByTestId('gallery-category-classic'))
  expect(
    screen.getByTestId('gallery-category-classic').querySelector('[data-slot="fork-motion-slider"]')
  ).not.toBeNull()
  expect(
    screen.getByTestId('studio-tab-gallery').querySelector('[data-slot="fork-motion-slider"]')
  ).not.toBeNull()

  // Switch to Editor, create a dirty draft, then test B6 discard-confirm exit freeze.
  const editorTab = screen.getByTestId('studio-tab-editor')
  fireEvent.mouseDown(editorTab, { button: 0 })
  fireEvent.click(editorTab)
  expect(editorTab.querySelector('[data-slot="fork-motion-slider"]')).not.toBeNull()

  fireEvent.pointerDown(screen.getByTestId('pixel-cell-0-0'), { button: 0, buttons: 1 })
  fireEvent.pointerUp(window)

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    fireEvent.click(screen.getByTestId('studio-footer-close-button'))
    const discardBar = screen.getByTestId('pixel-unsaved-draft-confirm')
    const summaryText = screen.getByTestId('pixel-discard-action-target').textContent!
    expect(summaryText.length).toBeGreaterThan(0)

    // Canceling keeps frozen summary text inside exiting ForkCollapse for 280ms.
    fireEvent.click(screen.getByTestId('pixel-discard-cancel'))
    expect(screen.queryByTestId('pixel-unsaved-draft-confirm')).toBeNull()
    expect(discardBar.closest('[data-fm-state]')?.getAttribute('data-fm-state')).toBe('exiting')
    expect(discardBar.textContent).toContain(summaryText)

    // Trigger close again and confirm discard -> parent sets bot=null immediately.
    fireEvent.click(screen.getByTestId('studio-footer-close-button'))
    fireEvent.click(screen.getByTestId('pixel-discard-confirm'))

    // B5 + B1: During 280ms exit, Alpha Bot badge & reset enabled state stay frozen; overlay is inert;
    // second Escape/outside dismiss cannot re-open the discard guard.
    const exitingContent = document.querySelector<HTMLElement>('[data-pa-modal="true"]')
    const exitingOverlay = document.querySelector<HTMLElement>('[data-slot="dialog-overlay"]')
    expect(exitingContent?.hasAttribute('inert')).toBe(true)
    expect(exitingContent?.getAttribute('data-pa-modal-state')).toBe('exiting')
    expect(exitingOverlay?.className).toContain('pointer-events-none!')
    expect(exitingContent?.textContent).toContain('Alpha Bot')
    expect(screen.getByTestId('studio-reset-default-button')).toHaveProperty('disabled', false)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByTestId('pixel-unsaved-draft-confirm')).toBeNull()

    // B3 + B5: During A's 280ms exit while app container is aria-hidden by Radix hideOthers and A stays enabled,
    // right-click Bot B -> menuitem -> open Bot B -> close Bot B -> Radix clears aria-hidden and focus lands on B.
    expect(botBButton.closest('[aria-hidden="true"]')).not.toBeNull()
    act(() => {
      vi.advanceTimersByTime(100)
    })
    fireEvent.contextMenu(screen.getByTestId('sidebar-bot-b-row'))
    fireEvent.click(screen.getByTestId('open-menu-b'))
    const botBMenuItem = screen.getByTestId('menu-change-avatar')
    botBMenuItem.focus()
    fireEvent.click(botBMenuItem)

    const botBDialog = document.querySelector<HTMLElement>('[data-pa-modal="true"]')
    expect(botBDialog?.hasAttribute('inert')).toBe(false)
    expect(botBDialog?.textContent).toContain('Beta Bot')
    expect(botBDialog?.textContent).not.toContain('Alpha Bot')
    expect(screen.getByTestId('studio-reset-default-button')).toHaveProperty('disabled', true)
    expect(screen.getByTestId('studio-tab-gallery').getAttribute('data-state')).toBe('active')
    expect(screen.queryByTestId('pixel-unsaved-draft-confirm')).toBeNull()

    fireEvent.click(screen.getByTestId('studio-footer-close-button'))
    act(() => {
      vi.advanceTimersByTime(FORK_DURATION_EXIT_MS)
    })
    expect(screen.queryByTestId('pixel-avatar-studio-presence')).toBeNull()
    expect(botBButton.closest('[aria-hidden="true"]')).toBeNull()
    expect(botAButton).toHaveProperty('disabled', false)
    expect(document.activeElement).toBe(botBButton)
  } finally {
    vi.useRealTimers()
  }
})

it('rapid_switch_bot_b_during_aria_hidden_exit_returns_focus_to_b_while_a_enabled', async () => {
  const botA = makeTestBot({ id: 'rapid-bot-a', name: 'Alpha', avatar: null })
  const botB = makeTestBot({ id: 'rapid-bot-b', name: 'Alpha Two', avatar: null })

  function RapidSwitchHarness(): React.JSX.Element {
    const [activeBot, setActiveBot] = useState<typeof botA | null>(null)
    const [menuBot, setMenuBot] = useState<typeof botA | null>(null)
    const [appHidden, setAppHidden] = useState(false)
    return (
      <div data-testid="rapid-app-root" aria-hidden={appHidden ? 'true' : undefined}>
        <div data-minimal-sidebar="">
          <div
            data-slot="context-menu-trigger"
            data-state={menuBot?.id === botA.id ? 'open' : 'closed'}
            data-testid="rapid-bot-a-row"
          >
            <button type="button" className="orca-ms-bot-main" data-testid="rapid-bot-a-btn">
              <span data-pixel-avatar={botA.id} />
              {botA.name}
            </button>
          </div>
          <div
            data-slot="context-menu-trigger"
            data-state={menuBot?.id === botB.id ? 'open' : 'closed'}
            data-testid="rapid-bot-b-row"
          >
            <button type="button" className="orca-ms-bot-main" data-testid="rapid-bot-b-btn">
              <span data-pixel-avatar={botB.id} />
              {botB.name}
            </button>
          </div>
          <button type="button" data-testid="rapid-open-menu-a" onClick={() => setMenuBot(botA)}>
            Menu A
          </button>
          <button type="button" data-testid="rapid-open-menu-b" onClick={() => setMenuBot(botB)}>
            Menu B
          </button>
          <button type="button" data-testid="rapid-set-hidden" onClick={() => setAppHidden(true)}>
            Hide app
          </button>
          <button
            type="button"
            data-testid="rapid-clear-hidden"
            onClick={() => setAppHidden(false)}
          >
            Show app
          </button>
          {menuBot ? (
            <div role="menu" data-slot="context-menu-content">
              <button
                type="button"
                role="menuitem"
                data-testid="rapid-menu-change-avatar"
                onClick={() => {
                  setActiveBot(menuBot)
                  setMenuBot(null)
                }}
              >
                Change pixel avatar…
              </button>
            </div>
          ) : null}
          <LazyPixelAvatarStudioHost bot={activeBot} onClose={() => setActiveBot(null)} />
        </div>
      </div>
    )
  }

  render(<RapidSwitchHarness />)

  const botAButton = screen.getByTestId('rapid-bot-a-btn')
  const botBButton = screen.getByTestId('rapid-bot-b-btn')

  // Open Studio for Bot A via right-click context menu.
  botAButton.focus()
  fireEvent.contextMenu(screen.getByTestId('rapid-bot-a-row'))
  fireEvent.click(screen.getByTestId('rapid-open-menu-a'))
  const menuA = screen.getByTestId('rapid-menu-change-avatar')
  menuA.focus()
  fireEvent.click(menuA)
  await screen.findByRole('dialog', { name: 'Pixel Avatar Studio' })

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    // Start exiting A; simulate Radix hideOthers keeping aria-hidden="true" on app root during 280ms exit.
    fireEvent.click(screen.getByTestId('studio-footer-close-button'))
    fireEvent.click(screen.getByTestId('rapid-set-hidden'))
    expect(botBButton.closest('[aria-hidden="true"]')).not.toBeNull()

    // While A exits under aria-hidden and stays fully enabled, right-click Bot B -> menuitem -> open B.
    act(() => {
      vi.advanceTimersByTime(100)
    })
    fireEvent.contextMenu(screen.getByTestId('rapid-bot-b-row'))
    fireEvent.click(screen.getByTestId('rapid-open-menu-b'))
    const menuB = screen.getByTestId('rapid-menu-change-avatar')
    menuB.focus()
    fireEvent.click(menuB)
    expect(screen.queryByTestId('rapid-menu-change-avatar')).toBeNull()
    expect(document.querySelector('[data-pa-modal="true"]')?.textContent).toContain('Alpha Two')

    // Close B and clear aria-hidden once exit settles; focus must return to B, never A.
    fireEvent.click(screen.getByTestId('studio-footer-close-button'))
    fireEvent.click(screen.getByTestId('rapid-clear-hidden'))
    act(() => {
      vi.advanceTimersByTime(FORK_DURATION_EXIT_MS)
    })
    expect(screen.queryByTestId('pixel-avatar-studio-presence')).toBeNull()
    expect(botAButton).toHaveProperty('disabled', false)
    expect(document.activeElement).toBe(botBButton)
  } finally {
    vi.useRealTimers()
  }
})

it('delayed_bot_b_menu_survives_bot_a_exit_settle_and_returns_focus_to_b', async () => {
  const botA = makeTestBot({ id: 'delayed-bot-a', name: 'Alpha Bot', avatar: null })
  const botB = makeTestBot({ id: 'delayed-bot-b', name: 'Beta Bot', avatar: null })
  const onBotBFocusOutside = vi.fn()
  mockDialogPresenceAnimations()

  function DelayedMenuHarness(): React.JSX.Element {
    const [activeBot, setActiveBot] = useState<typeof botA | null>(null)
    return (
      <div data-minimal-sidebar="">
        {[botA, botB].map((entry) => (
          <ContextMenu key={entry.id}>
            <ContextMenuTrigger asChild>
              <div data-testid={`delayed-row-${entry.id}`}>
                <button
                  type="button"
                  className="orca-ms-bot-main"
                  data-testid={`delayed-btn-${entry.id}`}
                >
                  <span data-pixel-avatar={entry.id} />
                  {entry.name}
                </button>
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent
              data-testid={`delayed-menu-${entry.id}`}
              onFocusOutside={entry.id === botB.id ? onBotBFocusOutside : undefined}
            >
              <ContextMenuItem
                data-testid={`delayed-item-${entry.id}`}
                onSelect={() => setActiveBot(entry)}
              >
                Change pixel avatar…
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        ))}
        <LazyPixelAvatarStudioHost bot={activeBot} onClose={() => setActiveBot(null)} />
      </div>
    )
  }

  render(<DelayedMenuHarness />)

  const botAButton = screen.getByTestId(`delayed-btn-${botA.id}`)
  const botBButton = screen.getByTestId(`delayed-btn-${botB.id}`)

  botAButton.focus()
  fireEvent.contextMenu(screen.getByTestId(`delayed-row-${botA.id}`), {
    button: 2,
    clientX: 10,
    clientY: 10
  })
  const itemA = await screen.findByTestId(`delayed-item-${botA.id}`)
  fireEvent.click(itemA)
  await screen.findByRole('dialog', { name: 'Pixel Avatar Studio' })

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    // Close A; real Radix hideOthers keeps app tree aria-hidden during the 280ms exit.
    fireEvent.click(screen.getByTestId('studio-footer-close-button'))
    expect(botBButton.closest('[aria-hidden="true"]')).not.toBeNull()

    // At 100ms, right-click Bot B to open real non-modal Radix ContextMenu and focus B's menuitem.
    act(() => {
      vi.advanceTimersByTime(100)
    })
    fireEvent.contextMenu(screen.getByTestId(`delayed-row-${botB.id}`), {
      button: 2,
      clientX: 10,
      clientY: 10
    })
    const menuB = screen.getByTestId(`delayed-menu-${botB.id}`)
    const itemB = screen.getByTestId(`delayed-item-${botB.id}`)
    itemB.focus()
    expect(menuB.getAttribute('data-state')).toBe('open')
    expect(document.activeElement).toBe(itemB)

    // Let A finish its 280ms exit before selecting B: B's open menu must not be dismissed or lose focus.
    act(() => {
      vi.advanceTimersByTime(FORK_DURATION_EXIT_MS)
    })
    await act(async () => {})
    expect(screen.queryByTestId('pixel-avatar-studio-presence')).toBeNull()
    expect(botBButton.closest('[aria-hidden="true"]')).toBeNull()
    expect(onBotBFocusOutside).not.toHaveBeenCalled()
    expect(screen.getByTestId(`delayed-menu-${botB.id}`).getAttribute('data-state')).toBe('open')
    expect(document.activeElement).toBe(itemB)

    // Now select B's menu item after A's exit settled, then close B -> focus returns to B while A stays enabled.
    fireEvent.click(itemB)
    expect(document.querySelector('[data-pa-modal="true"]')?.textContent).toContain('Beta Bot')
    fireEvent.click(screen.getByTestId('studio-footer-close-button'))
    act(() => {
      vi.advanceTimersByTime(FORK_DURATION_EXIT_MS)
    })
    expect(screen.queryByTestId('pixel-avatar-studio-presence')).toBeNull()
    expect(botAButton).toHaveProperty('disabled', false)
    expect(document.activeElement).toBe(botBButton)
  } finally {
    vi.useRealTimers()
  }
})

it('closed_menu_or_body_focus_still_restores_bot_a_after_exit', async () => {
  const botA = makeTestBot({ id: 'restore-bot-a', name: 'Alpha Bot', avatar: null })

  function RestoreHarness(): React.JSX.Element {
    const [activeBot, setActiveBot] = useState<typeof botA | null>(null)
    const [showClosingMenu, setShowClosingMenu] = useState(false)
    return (
      <div data-minimal-sidebar="">
        <div data-slot="context-menu-trigger" data-testid="restore-row-a">
          <button type="button" className="orca-ms-bot-main" data-testid="restore-btn-a">
            {botA.name}
          </button>
        </div>
        <button type="button" data-testid="restore-open-a" onClick={() => setActiveBot(botA)}>
          Open A
        </button>
        <button
          type="button"
          data-testid="restore-show-closing-menu"
          onClick={() => setShowClosingMenu(true)}
        >
          Show closing menu
        </button>
        {showClosingMenu ? (
          <div role="menu" data-slot="context-menu-content" data-state="closed">
            <button type="button" role="menuitem" data-testid="restore-closing-menu-item">
              Closing item
            </button>
          </div>
        ) : null}
        <LazyPixelAvatarStudioHost bot={activeBot} onClose={() => setActiveBot(null)} />
      </div>
    )
  }

  render(<RestoreHarness />)
  const botAButton = screen.getByTestId('restore-btn-a')

  // Body focus during exit restores focus to Bot A.
  fireEvent.contextMenu(screen.getByTestId('restore-row-a'))
  fireEvent.click(screen.getByTestId('restore-open-a'))
  await screen.findByRole('dialog', { name: 'Pixel Avatar Studio' })

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    fireEvent.click(screen.getByTestId('studio-footer-close-button'))
    botAButton.blur()
    act(() => {
      vi.advanceTimersByTime(FORK_DURATION_EXIT_MS)
    })
    expect(document.activeElement).toBe(botAButton)

    // Focus stranded on a data-state="closed" menuitem still restores focus to Bot A.
    fireEvent.contextMenu(screen.getByTestId('restore-row-a'))
    fireEvent.click(screen.getByTestId('restore-open-a'))
    fireEvent.click(screen.getByTestId('studio-footer-close-button'))
    fireEvent.click(screen.getByTestId('restore-show-closing-menu'))
    screen.getByTestId('restore-closing-menu-item').focus()
    act(() => {
      vi.advanceTimersByTime(FORK_DURATION_EXIT_MS)
    })
    expect(document.activeElement).toBe(botAButton)
  } finally {
    vi.useRealTimers()
  }
})
