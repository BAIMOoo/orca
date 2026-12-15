// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { publishBots, setBotHostListing, stampBotHost } from '@/lib/bot-catalog-snapshot'
import { botRefKey } from '@/lib/bot-hosts'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import type { Bot } from '../../../../shared/bot-types'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'

type PendingRead = {
  key: string
  resolve: (png: string | null) => void
}

const mocks = vi.hoisted(
  (): {
    pngByRef: Map<string, string | null>
    deferKeys: Set<string>
    pending: PendingRead[]
  } => ({
    pngByRef: new Map(),
    deferKeys: new Set(),
    pending: []
  })
)

vi.mock('@/lib/bot-catalog', () => ({
  readBotAvatarPng: (bot: { hostId: ExecutionHostId; id: string }) => {
    const key = `${bot.hostId}\u0000${bot.id}`
    if (mocks.deferKeys.has(key)) {
      return new Promise<string | null>((resolve) => {
        mocks.pending.push({ key, resolve })
      })
    }
    return Promise.resolve(mocks.pngByRef.get(key) ?? null)
  }
}))

import { resolvePixelAvatarSpec as resolveSharedSpec } from '../bots/bot-pixel-avatars'
import { MinimalSidebarBotGroupList } from './MinimalSidebarBotsView'
import { MinimalSidebarBotContextMenu } from './MinimalSidebarBotMenus'
import { MinimalSidebarPixelAvatar, resolvePixelAvatarSpec } from './MinimalSidebarPixelAvatar'
import { MinimalSidebarRowItem } from './MinimalSidebarRow'
import type { MinimalSidebarBotGroup, MinimalSidebarRow } from './minimal-sidebar-types'

const PAIRED_HOST: ExecutionHostId = 'runtime:paired-mac'
const SHARE_HOST: ExecutionHostId = 'runtime:team-share'
const OFFLINE_HOST: ExecutionHostId = 'runtime:offline-host'

const EMPTY_COUNTS = { needsYou: 0, failed: 0, working: 0, doneUnread: 0, urgent: 0 } as const
const NOOP = (): void => {}
const BOT_MENU_HANDLERS = {
  onRenameBot: NOOP,
  onToggleBotPaused: NOOP,
  onMarkBotRead: NOOP,
  onCopyText: NOOP,
  onShareBot: NOOP,
  onOpenBotSettings: NOOP
}
const CHAT_MENU_HANDLERS = {
  onRenameSession: NOOP,
  onMarkRowRead: NOOP,
  onMarkRowUnread: NOOP,
  onSettleRow: NOOP,
  onRestoreRow: NOOP,
  onCopyText: NOOP,
  onDeleteSession: NOOP
}

function makeBotGroup(bot: Bot, offline = false): MinimalSidebarBotGroup {
  return {
    bot: {
      botKey: botRefKey(bot),
      bot,
      name: bot.name,
      hostId: bot.hostId,
      hostLabel: bot.hostId,
      offline,
      sidebarIndex: 0,
      listedNeedsOwner: 0,
      fallbackStatus: 'idle',
      homeStatus: 'idle',
      fallbackUnread: false,
      active: false
    },
    homeRow: null,
    topicRows: [],
    rows: [],
    counts: EMPTY_COUNTS,
    dotStatus: 'idle',
    countTone: null,
    priority: 0,
    lastActivityAt: 0
  }
}

function makeFusedRow(bot: Bot): MinimalSidebarRow {
  return {
    id: `fused:${botRefKey(bot)}`,
    kind: 'bot_home',
    isHomeChat: true,
    isFusedBot: true,
    botKey: botRefKey(bot),
    botId: bot.id,
    botName: bot.name,
    hostId: bot.hostId,
    hostLabel: bot.hostId,
    title: `${bot.name} · Home`,
    summary: '',
    status: 'idle',
    unread: false,
    lastActivityAt: 0,
    repoName: '',
    branch: '',
    path: '',
    selected: false,
    target: { kind: 'bot_home', bot }
  }
}

beforeEach(() => {
  mocks.pngByRef.clear()
  mocks.deferKeys.clear()
  mocks.pending = []
  setBotHostListing({
    hosts: [
      { hostId: LOCAL_EXECUTION_HOST_ID, state: 'live' },
      { hostId: PAIRED_HOST, state: 'live' },
      { hostId: SHARE_HOST, state: 'live' },
      { hostId: OFFLINE_HOST, state: 'offline' }
    ],
    updateNeeded: []
  })
  publishBots([], { threadReplies: false, webhooks: false }, LOCAL_EXECUTION_HOST_ID)
  publishBots([], { threadReplies: false, webhooks: false }, PAIRED_HOST)
  publishBots([], { threadReplies: false, webhooks: false }, SHARE_HOST)
  publishBots([], { threadReplies: false, webhooks: false }, OFFLINE_HOST)
})

afterEach(() => {
  cleanup()
  setBotHostListing({
    hosts: [{ hostId: LOCAL_EXECUTION_HOST_ID, state: 'live' }],
    updateNeeded: []
  })
  publishBots([])
})

it.each([false, true])(
  'opens pixel avatars only when the context-menu Bot is online (%s)',
  async (offline) => {
    const bot = makeTestBot()
    const onOpenPixelAvatarStudio = vi.fn()
    render(
      <ConfirmationDialogContext value={async () => false}>
        <MinimalSidebarBotContextMenu
          group={makeBotGroup(bot, offline)}
          handlers={{ ...BOT_MENU_HANDLERS, onOpenPixelAvatarStudio }}
        >
          <button type="button">Bot</button>
        </MinimalSidebarBotContextMenu>
      </ConfirmationDialogContext>
    )
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Bot' }))
    const item = await screen.findByRole('menuitem', { name: 'Change pixel avatar…' })
    expect(item.hasAttribute('data-disabled')).toBe(offline)
    fireEvent.click(item)
    if (offline) {
      expect(onOpenPixelAvatarStudio).not.toHaveBeenCalled()
    } else {
      expect(onOpenPixelAvatarStudio).toHaveBeenCalledWith(bot)
    }
  }
)

describe('MinimalSidebarPixelAvatar and sidebar row wiring', () => {
  it('renders the shared pixel sprite when the bot uses a default mascot or no avatar', () => {
    const bot = makeTestBot({ id: 'ms-pixel-bot', name: 'Atlas', avatar: 'mascot:A1' })

    const { container } = render(<MinimalSidebarPixelAvatar botId={bot.id} bot={bot} size={20} />)
    const svg = container.querySelector('svg')
    expect(svg?.getAttribute('data-pixel-avatar')).toBe('ms-pixel-bot')
    expect(svg?.getAttribute('data-pixel-sprite')).toBe(resolveSharedSpec('ms-pixel-bot').spriteId)
    expect(resolvePixelAvatarSpec('ms-pixel-bot')).toBe(resolveSharedSpec('ms-pixel-bot'))
  })

  it('preserves explicit emoji in both Bots contact rows and fused Sessions rows (B1)', () => {
    const emojiBot = makeTestBot({ id: 'ms-emoji-bot', name: 'Fox', avatar: '🦊' })

    const botsView = render(
      <MinimalSidebarBotGroupList
        groups={[makeBotGroup(emojiBot)]}
        expandedBotKeys={new Set()}
        query=""
        now={1000}
        onToggleBot={NOOP}
        onSelectBot={NOOP}
        onSelectRow={NOOP}
        onHoverStart={NOOP}
        onHoverEnd={NOOP}
        botMenuHandlers={BOT_MENU_HANDLERS}
        botChatMenuHandlers={CHAT_MENU_HANDLERS}
      />
    )
    const botsAvatar = botsView.container.querySelector('[data-pixel-avatar="ms-emoji-bot"]')
    expect(botsAvatar?.getAttribute('data-avatar-source')).toBe('emoji')
    expect(botsAvatar?.textContent).toBe('🦊')
    expect(botsView.container.querySelector('svg[data-pixel-avatar]')).toBeNull()

    const fusedView = render(
      <MinimalSidebarRowItem
        row={makeFusedRow(emojiBot)}
        query=""
        now={1000}
        onSelect={NOOP}
        onHoverStart={NOOP}
        onHoverEnd={NOOP}
      />
    )
    const fusedAvatar = fusedView.container.querySelector('[data-pixel-avatar="ms-emoji-bot"]')
    expect(fusedAvatar?.getAttribute('data-avatar-source')).toBe('emoji')
    expect(fusedAvatar?.textContent).toBe('🦊')
    expect(fusedView.container.querySelector('svg[data-pixel-avatar]')).toBeNull()
  })

  it('shows the shared initial placeholder instead of a pixel face while an upload is pending or offline (B1)', async () => {
    const pendingBot = makeTestBot({ id: 'ms-pending-upload', name: 'Photo', avatar: 'upload:v1' })
    mocks.deferKeys.add(botRefKey(pendingBot))

    const view = render(
      <MinimalSidebarPixelAvatar botId={pendingBot.id} bot={pendingBot} size={24} />
    )
    const pendingAvatar = view.container.querySelector('[data-pixel-avatar="ms-pending-upload"]')
    expect(pendingAvatar?.getAttribute('data-avatar-source')).toBe('upload-pending')
    expect(pendingAvatar?.textContent).toBe('P')
    expect(view.container.querySelector('svg')).toBeNull()

    expect(mocks.pending).toHaveLength(1)
    await act(async () => {
      mocks.pending[0]!.resolve('UE5H')
      await Promise.resolve()
    })
    await vi.waitFor(() => {
      expect(view.container.querySelector('img')?.getAttribute('src')).toBe(
        'data:image/png;base64,UE5H'
      )
    })

    const offlineBot = stampBotHost(
      OFFLINE_HOST,
      makeTestBot({ id: 'ms-offline-upload', name: 'Orbit', avatar: 'upload:v1' })
    )
    const offlineView = render(
      <MinimalSidebarPixelAvatar botId={offlineBot.id} bot={offlineBot} size={24} />
    )
    const offlineAvatar = offlineView.container.querySelector(
      '[data-pixel-avatar="ms-offline-upload"]'
    )
    expect(offlineAvatar?.getAttribute('data-avatar-source')).toBe('upload-pending')
    expect(offlineAvatar?.textContent).toBe('O')
    expect(offlineView.container.querySelector('svg')).toBeNull()
  })

  it('resolves host-qualified uploads when paired and Team Share rows share the same botId (B2)', async () => {
    const pairedBot = stampBotHost(
      PAIRED_HOST,
      makeTestBot({ id: 'shared-bot-id', name: 'Atlas Paired', avatar: 'upload:v1' })
    )
    const sharedBot = stampBotHost(
      SHARE_HOST,
      makeTestBot({ id: 'shared-bot-id', name: 'Atlas Shared', avatar: 'upload:v1' })
    )
    publishBots([pairedBot], { threadReplies: false, webhooks: false }, PAIRED_HOST)
    publishBots([sharedBot], { threadReplies: false, webhooks: false }, SHARE_HOST)
    mocks.pngByRef.set(botRefKey(pairedBot), 'UEFJUkVE')
    mocks.pngByRef.set(botRefKey(sharedBot), 'U0hBUkVE')

    const botsView = render(
      <MinimalSidebarBotGroupList
        groups={[makeBotGroup(pairedBot), makeBotGroup(sharedBot)]}
        expandedBotKeys={new Set()}
        query=""
        now={1000}
        onToggleBot={NOOP}
        onSelectBot={NOOP}
        onSelectRow={NOOP}
        onHoverStart={NOOP}
        onHoverEnd={NOOP}
        botMenuHandlers={BOT_MENU_HANDLERS}
        botChatMenuHandlers={CHAT_MENU_HANDLERS}
      />
    )
    await vi.waitFor(() => {
      const imgs = [
        ...botsView.container.querySelectorAll<HTMLImageElement>('img[data-avatar-source="upload"]')
      ]
      expect(imgs.map((img) => img.getAttribute('src'))).toEqual([
        'data:image/png;base64,UEFJUkVE',
        'data:image/png;base64,U0hBUkVE'
      ])
    })
    expect(botsView.container.querySelector('svg[data-pixel-avatar]')).toBeNull()

    // Fused Sessions rows preserve the same host-qualified upload resolution even when one route is offline.
    setBotHostListing({
      hosts: [
        { hostId: LOCAL_EXECUTION_HOST_ID, state: 'live' },
        { hostId: PAIRED_HOST, state: 'live' },
        { hostId: SHARE_HOST, state: 'offline' }
      ],
      updateNeeded: []
    })
    const offlineShareBot = stampBotHost(
      SHARE_HOST,
      makeTestBot({ id: 'shared-bot-id-2', name: 'Remote Shared', avatar: 'upload:v1' })
    )
    const livePairedBot = stampBotHost(
      PAIRED_HOST,
      makeTestBot({ id: 'shared-bot-id-2', name: 'Remote Paired', avatar: 'upload:v1' })
    )
    publishBots([livePairedBot], { threadReplies: false, webhooks: false }, PAIRED_HOST)
    publishBots([offlineShareBot], { threadReplies: false, webhooks: false }, SHARE_HOST)
    mocks.pngByRef.set(botRefKey(livePairedBot), 'TElWRQ==')

    const fusedView = render(
      <>
        <MinimalSidebarRowItem
          row={makeFusedRow(livePairedBot)}
          query=""
          now={1000}
          onSelect={NOOP}
          onHoverStart={NOOP}
          onHoverEnd={NOOP}
        />
        <MinimalSidebarRowItem
          row={makeFusedRow(offlineShareBot)}
          query=""
          now={1000}
          onSelect={NOOP}
          onHoverStart={NOOP}
          onHoverEnd={NOOP}
        />
      </>
    )
    await vi.waitFor(() => {
      expect(
        fusedView.container
          .querySelector<HTMLImageElement>('img[data-avatar-source="upload"]')
          ?.getAttribute('src')
      ).toBe('data:image/png;base64,TElWRQ==')
    })
    const offlineSlot = fusedView.container.querySelector('[data-avatar-source="upload-pending"]')
    expect(offlineSlot?.textContent).toBe('R')
    expect(fusedView.container.querySelector('svg[data-pixel-avatar]')).toBeNull()
  })
})
