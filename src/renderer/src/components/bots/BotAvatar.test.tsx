// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  resetMinimalSidebarPrefsForTest,
  setMinimalSidebarEnabled
} from '@/components/minimal-sidebar/minimal-sidebar-prefs-store'
import { setBotHostListing } from '@/lib/bot-catalog-snapshot'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'

const mocks = vi.hoisted((): { uploadPng: string | null } => ({
  uploadPng: null
}))

vi.mock('@/lib/bot-catalog', () => ({
  readBotAvatarPng: async () => mocks.uploadPng
}))

import { BotAvatar } from './BotAvatar'
import { BOT_MASCOT_URLS } from './bot-mascots'
import { getBotPixelAvatarDataUri } from './bot-pixel-avatars'

beforeEach(() => {
  mocks.uploadPng = null
  window.localStorage.clear()
  resetMinimalSidebarPrefsForTest()
  setBotHostListing({
    hosts: [{ hostId: LOCAL_EXECUTION_HOST_ID, state: 'live' }],
    updateNeeded: []
  })
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  resetMinimalSidebarPrefsForTest()
})

describe('BotAvatar pixel mode rendering', () => {
  it('renders crisp pixelated image and subtle contour in minimal mode, and restores original when off', () => {
    const bot = makeTestBot({ id: 'pixel-bot', name: 'Atlas', avatar: 'mascot:A1' })
    const { container } = render(<BotAvatar bot={bot} />)

    let tile = container.querySelector('span')
    let img = container.querySelector('img')
    expect(tile?.hasAttribute('data-pixel-avatar-tile')).toBe(false)
    expect(img?.getAttribute('src')).toBe(BOT_MASCOT_URLS.A1)
    expect(img?.style.imageRendering).toBe('')

    act(() => setMinimalSidebarEnabled(true))
    tile = container.querySelector('span')
    img = container.querySelector('img')
    expect(tile?.hasAttribute('data-pixel-avatar-tile')).toBe(true)
    expect(tile?.className).toContain('after:inset-ring')
    expect(img?.getAttribute('src')).toBe(getBotPixelAvatarDataUri('pixel-bot'))
    expect(img?.style.imageRendering).toBe('pixelated')

    act(() => setMinimalSidebarEnabled(false))
    tile = container.querySelector('span')
    img = container.querySelector('img')
    expect(tile?.hasAttribute('data-pixel-avatar-tile')).toBe(false)
    expect(img?.getAttribute('src')).toBe(BOT_MASCOT_URLS.A1)
    expect(img?.style.imageRendering).toBe('')
  })

  it('preserves explicit emoji fallback and uploaded image priority in minimal mode', async () => {
    setMinimalSidebarEnabled(true)

    const emojiBot = makeTestBot({ id: 'emoji-bot', name: 'Fox', avatar: '🦊' })
    const emojiView = render(<BotAvatar bot={emojiBot} />)
    expect(emojiView.container.querySelector('img')).toBeNull()
    expect(emojiView.container.textContent).toBe('🦊')

    mocks.uploadPng = 'UE5H'
    const uploadBot = makeTestBot({ id: 'upload-bot', name: 'Photo', avatar: 'upload:v1' })
    const uploadView = render(<BotAvatar bot={uploadBot} />)
    await vi.waitFor(() => {
      const img = uploadView.container.querySelector('img')
      expect(img?.getAttribute('src')).toBe('data:image/png;base64,UE5H')
      expect(img?.style.imageRendering).toBe('')
    })
    expect(uploadView.container.querySelector('[data-pixel-avatar-tile]')).toBeNull()
  })
})
