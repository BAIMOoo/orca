// @vitest-environment happy-dom
import { createHash } from 'node:crypto'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FORK_DURATION_EXIT_MS } from '@/components/fork-motion'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { BotPicturePicker } from '@/components/bots/BotPicturePicker'
import { MinimalSidebarPixelAvatar } from '@/components/minimal-sidebar/MinimalSidebarPixelAvatar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { uploadBotAvatar, updateBot } from '@/lib/bot-catalog'
import type * as BotCatalog from '@/lib/bot-catalog'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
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
