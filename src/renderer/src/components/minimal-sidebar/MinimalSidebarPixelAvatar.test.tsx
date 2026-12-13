// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { publishBots, setBotHostListing } from '@/lib/bot-catalog-snapshot'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'

const mocks = vi.hoisted((): { uploadPng: string | null } => ({
  uploadPng: null
}))

vi.mock('@/lib/bot-catalog', () => ({
  readBotAvatarPng: async () => mocks.uploadPng
}))

import { resolvePixelAvatarSpec as resolveSharedSpec } from '../bots/bot-pixel-avatars'
import { MinimalSidebarPixelAvatar, resolvePixelAvatarSpec } from './MinimalSidebarPixelAvatar'

beforeEach(() => {
  mocks.uploadPng = null
  setBotHostListing({
    hosts: [{ hostId: LOCAL_EXECUTION_HOST_ID, state: 'live' }],
    updateNeeded: []
  })
  publishBots([])
})

afterEach(() => {
  cleanup()
  setBotHostListing({
    hosts: [{ hostId: LOCAL_EXECUTION_HOST_ID, state: 'live' }],
    updateNeeded: []
  })
  publishBots([])
})

describe('MinimalSidebarPixelAvatar', () => {
  it('renders the shared pixel sprite when the bot has no uploaded image', () => {
    const bot = makeTestBot({ id: 'ms-pixel-bot', avatar: 'mascot:A1' })
    publishBots([bot], { threadReplies: false, webhooks: false }, LOCAL_EXECUTION_HOST_ID)

    const { container } = render(<MinimalSidebarPixelAvatar botId="ms-pixel-bot" size={20} muted />)
    const svg = container.querySelector('svg')
    expect(svg).not.toBeNull()
    expect(svg?.getAttribute('data-pixel-avatar')).toBe('ms-pixel-bot')
    expect(svg?.getAttribute('data-pixel-sprite')).toBe(resolveSharedSpec('ms-pixel-bot').spriteId)
    expect(svg?.getAttribute('width')).toBe('20')
    expect(svg?.classList.contains('is-muted')).toBe(true)
    expect(resolvePixelAvatarSpec('ms-pixel-bot')).toBe(resolveSharedSpec('ms-pixel-bot'))
  })

  it('prioritizes a custom uploaded image when the listed bot has one', async () => {
    mocks.uploadPng = 'UE5H'
    const bot = makeTestBot({ id: 'ms-upload-bot', avatar: 'upload:v1' })
    publishBots([bot], { threadReplies: false, webhooks: false }, LOCAL_EXECUTION_HOST_ID)

    const { container } = render(<MinimalSidebarPixelAvatar botId="ms-upload-bot" size={24} />)
    await vi.waitFor(() => {
      const img = container.querySelector('img')
      expect(img?.getAttribute('src')).toBe('data:image/png;base64,UE5H')
      expect(img?.getAttribute('data-avatar-source')).toBe('upload')
      expect(img?.style.imageRendering).toBe('auto')
    })
    expect(container.querySelector('svg')).toBeNull()
  })
})
