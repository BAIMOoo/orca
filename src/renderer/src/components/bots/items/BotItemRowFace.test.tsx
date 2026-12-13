// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  resetMinimalSidebarPrefsForTest,
  setMinimalSidebarEnabled
} from '@/components/minimal-sidebar/minimal-sidebar-prefs-store'
import { setBotHostListing } from '@/lib/bot-catalog-snapshot'
import type { Bot } from '../../../../../shared/bot-types'
import { makeTestBot } from '../../../../../shared/bots/bot.test-fixture'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'

type Read = { botId: string; settle: (png: string | null) => void }
const reads = vi.hoisted((): { list: Read[] } => ({ list: [] }))

vi.mock('@/lib/bot-catalog', () => ({
  readBotAvatarPng: (bot: { id: string }) =>
    new Promise<string | null>((resolve) => {
      reads.list.push({ botId: bot.id, settle: resolve })
    })
}))
vi.mock('@/lib/window-activity/window-park-visibility', () => ({
  getWindowParkVisible: () => true,
  subscribeWindowParkVisibility: () => () => {}
}))

import { BOT_MASCOT_URLS } from '../bot-mascots'
import { getBotPixelAvatarDataUri } from '../bot-pixel-avatars'
import { BotItemRowFace } from './BotItemRowFace'
import { BotGroupFacePicturesContext, useBotGroupFacePictures } from './bot-group-face-pictures'

function GroupPanelFaces({ bots }: { bots: readonly Bot[] }): React.JSX.Element {
  const pictures = useBotGroupFacePictures()
  return (
    <BotGroupFacePicturesContext.Provider value={pictures}>
      {bots.map((bot) => (
        <div key={bot.id} data-testid={`face-${bot.id}`}>
          <BotItemRowFace bot={bot} />
        </div>
      ))}
    </BotGroupFacePicturesContext.Provider>
  )
}

beforeEach(() => {
  reads.list = []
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

describe('BotItemRowFace in BotGroupFacePicturesContext (B3)', () => {
  it('switches mascot and null-avatar group rows to pixel faces in minimal mode and restores on toggle off', () => {
    const mascotBot = makeTestBot({ id: 'group-mascot-bot', name: 'Atlas', avatar: 'mascot:A1' })
    const plainBot = makeTestBot({ id: 'group-plain-bot', name: 'Nova', avatar: null })

    const view = render(<GroupPanelFaces bots={[mascotBot, plainBot]} />)
    expect(
      view.getByTestId('face-group-mascot-bot').querySelector('img')?.getAttribute('src')
    ).toBe(BOT_MASCOT_URLS.A1)
    expect(view.getByTestId('face-group-plain-bot').querySelector('img')).toBeNull()
    expect(view.getByTestId('face-group-plain-bot').textContent).toBe('N')

    act(() => setMinimalSidebarEnabled(true))
    expect(
      view.getByTestId('face-group-mascot-bot').querySelector('img')?.getAttribute('src')
    ).toBe(getBotPixelAvatarDataUri('group-mascot-bot'))
    expect(view.getByTestId('face-group-plain-bot').querySelector('img')?.getAttribute('src')).toBe(
      getBotPixelAvatarDataUri('group-plain-bot')
    )

    act(() => setMinimalSidebarEnabled(false))
    expect(
      view.getByTestId('face-group-mascot-bot').querySelector('img')?.getAttribute('src')
    ).toBe(BOT_MASCOT_URLS.A1)
    expect(view.getByTestId('face-group-plain-bot').querySelector('img')).toBeNull()
    expect(view.getByTestId('face-group-plain-bot').textContent).toBe('N')
  })

  it('preserves explicit emoji and group batch upload cache priority in minimal mode', async () => {
    setMinimalSidebarEnabled(true)
    const emojiBot = makeTestBot({ id: 'group-emoji-bot', name: 'Fox', avatar: '🦊' })
    const uploadBot = makeTestBot({ id: 'group-upload-bot', name: 'Photo', avatar: 'upload:v1' })

    const view = render(<GroupPanelFaces bots={[emojiBot, uploadBot]} />)

    expect(view.getByTestId('face-group-emoji-bot').querySelector('img')).toBeNull()
    expect(view.getByTestId('face-group-emoji-bot').textContent).toBe('🦊')

    // Pending upload uses initial fallback rather than pixel face, and loads via batch cache.
    expect(view.getByTestId('face-group-upload-bot').querySelector('img')).toBeNull()
    expect(view.getByTestId('face-group-upload-bot').textContent).toBe('P')
    expect(reads.list).toHaveLength(1)
    expect(reads.list[0]!.botId).toBe('group-upload-bot')

    await act(async () => {
      reads.list[0]!.settle('UE5H')
      await Promise.resolve()
    })
    await vi.waitFor(() => {
      expect(
        view.getByTestId('face-group-upload-bot').querySelector('img')?.getAttribute('src')
      ).toBe('data:image/png;base64,UE5H')
    })
  })
})
