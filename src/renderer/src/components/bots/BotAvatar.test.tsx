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

const mocks = vi.hoisted((): { resolveUpload: ((png: string | null) => void) | null } => ({
  resolveUpload: null
}))

vi.mock('@/lib/bot-catalog', () => ({
  readBotAvatarPng: () =>
    new Promise<string | null>((resolve) => {
      mocks.resolveUpload = resolve
    })
}))

import { BotAvatar } from './BotAvatar'
import { BOT_MASCOT_URLS } from './bot-mascots'
import { getBotPixelAvatarDataUri } from './bot-pixel-avatars'

beforeEach(() => {
  mocks.resolveUpload = null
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
  it('toggles default mascot bots between pixel avatar and original mascot', () => {
    const bot = makeTestBot({ id: 'pixel-bot', name: 'Atlas', avatar: 'mascot:A1' })
    const { container } = render(<BotAvatar bot={bot} />)

    expect(container.querySelector('img')?.getAttribute('src')).toBe(BOT_MASCOT_URLS.A1)

    act(() => setMinimalSidebarEnabled(true))
    expect(container.querySelector('img')?.getAttribute('src')).toBe(
      getBotPixelAvatarDataUri('pixel-bot')
    )

    act(() => setMinimalSidebarEnabled(false))
    expect(container.querySelector('img')?.getAttribute('src')).toBe(BOT_MASCOT_URLS.A1)
  })

  it('preserves explicit emoji and keeps upload pending on initial fallback instead of pixel face', async () => {
    setMinimalSidebarEnabled(true)

    const emojiBot = makeTestBot({ id: 'emoji-bot', name: 'Fox', avatar: '🦊' })
    const emojiView = render(<BotAvatar bot={emojiBot} />)
    expect(emojiView.container.querySelector('img')).toBeNull()
    expect(emojiView.container.textContent).toBe('🦊')

    const uploadBot = makeTestBot({ id: 'upload-bot', name: 'Photo', avatar: 'upload:v1' })
    const uploadView = render(<BotAvatar bot={uploadBot} />)
    expect(uploadView.container.querySelector('img')).toBeNull()
    expect(uploadView.container.textContent).toBe('P')

    await act(async () => {
      mocks.resolveUpload?.('UE5H')
      await Promise.resolve()
    })
    await vi.waitFor(() => {
      expect(uploadView.container.querySelector('img')?.getAttribute('src')).toBe(
        'data:image/png;base64,UE5H'
      )
    })
  })
})
