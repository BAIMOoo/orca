// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  resetMinimalSidebarPrefsForTest,
  setMinimalSidebarEnabled
} from '@/components/minimal-sidebar/minimal-sidebar-prefs-store'
import { isBotPixelAvatarDataUri } from '@/components/bots/bot-pixel-avatars'
import { setBotHostListing } from '@/lib/bot-catalog-snapshot'
import type { Bot } from '../../../../../shared/bot-types'
import { mascotAvatar, PICKABLE_BOT_MASCOT_IDS } from '../../../../../shared/bot-avatar'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'

const mocks = vi.hoisted(
  (): {
    catalog: Bot[]
    uploadPng: string | null
    uploadBotAvatar: ReturnType<typeof vi.fn>
  } => ({
    catalog: [],
    uploadPng: null,
    uploadBotAvatar: vi.fn()
  })
)

vi.mock('@/lib/bot-catalog', () => ({
  readHostBots: () => mocks.catalog,
  uploadBotAvatar: mocks.uploadBotAvatar,
  readBotAvatarPng: vi.fn(async () => mocks.uploadPng)
}))
vi.mock('@/lib/bot-host-refresh', () => ({ beginBotHostUpdate: () => () => {} }))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

import { useBotPictureSetting } from './use-bot-picture-setting'

function makeBot(overrides: Partial<Bot> = {}): Bot {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the hook reads only these fields.
  return {
    id: 'editor-bot',
    hostId: LOCAL_EXECUTION_HOST_ID,
    name: 'Scout',
    avatar: mascotAvatar(PICKABLE_BOT_MASCOT_IDS[0]),
    avatarColor: null,
    ...overrides
  } as Bot
}

beforeEach(() => {
  mocks.uploadPng = null
  mocks.catalog = [makeBot()]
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
  vi.clearAllMocks()
})

describe('useBotPictureSetting original asset bypass under minimal mode', () => {
  it('never leaks a pixel SVG into custom preview for null or emoji bots when minimal mode is on', () => {
    setMinimalSidebarEnabled(true)

    const nullBot = makeBot({ avatar: null })
    mocks.catalog = [nullBot]
    const nullHook = renderHook(() =>
      useBotPictureSetting(
        nullBot,
        vi.fn(async () => null)
      )
    )
    expect(nullHook.result.current.custom?.src ?? null).toBeNull()
    expect(isBotPixelAvatarDataUri(nullHook.result.current.custom?.src)).toBe(false)

    const emojiBot = makeBot({ avatar: '🦊' })
    mocks.catalog = [emojiBot]
    const emojiHook = renderHook(() =>
      useBotPictureSetting(
        emojiBot,
        vi.fn(async () => null)
      )
    )
    expect(emojiHook.result.current.custom?.src ?? null).toBeNull()
    expect(emojiHook.result.current.custom?.fallback).toBe('🦊')
  })

  it('loads the real uploaded PNG in the editor while minimal mode is on', async () => {
    setMinimalSidebarEnabled(true)
    mocks.uploadPng = 'UE5H'
    const uploadBot = makeBot({ id: 'editor-upload-bot', avatar: 'upload:v1' })
    mocks.catalog = [uploadBot]

    const { result } = renderHook(() =>
      useBotPictureSetting(
        uploadBot,
        vi.fn(async () => null)
      )
    )
    await vi.waitFor(() => {
      expect(result.current.custom?.src).toBe('data:image/png;base64,UE5H')
    })
    expect(isBotPixelAvatarDataUri(result.current.custom?.src)).toBe(false)
  })
})
