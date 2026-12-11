import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as BotHostsModule from '@/lib/bot-hosts'
import { botRefKey } from '@/lib/bot-hosts'
import type { BotItemActivityMarks } from '@/components/activity/inbox/activity-inbox-bot-item-marks'
import type { DashboardAgentRow } from '@/components/dashboard/rows/dashboard-agent-row'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'

const openBotHomeTabSpy = vi.fn<(_bot: Bot) => Promise<boolean>>(() => Promise.resolve(true))
const openBotFromSidebarSpy = vi.fn((_bot: Bot, onOpened: () => void) => {
  onOpened()
  return true
})
const openBotHomePanelFromSidebarSpy = vi.fn((_bot: Bot, onOpened: () => void) => {
  onOpened()
})
const openBotItemSpy = vi.fn()
const openBotSessionSpy = vi.fn()
const openWorkspaceChatRowSpy = vi.fn()
const activateWorktreeAgentPaneSpy = vi.fn()
const activateWorktreeFromSidebarSpy = vi.fn<(...args: unknown[]) => Promise<boolean>>(() =>
  Promise.resolve(true)
)
const callBotRpcSpy = vi.fn<(...args: unknown[]) => Promise<unknown>>(() => Promise.resolve({}))
const markBotItemsSeenSpy = vi.fn<(...args: unknown[]) => Promise<void>>(() => Promise.resolve())
const readBotItemsSeenSpy = vi.fn<(_bot: Bot) => number>(() => 10)
const applyBotItemActivityMarksSpy = vi.fn()
const setWorkspaceUnreadByUserSpy = vi.fn()
const acknowledgeAgentsSpy = vi.fn()
let storeBotItemActivityMarks: BotItemActivityMarks = {}

vi.mock('@/store/index', () => ({
  useAppStore: {
    getState: () => ({
      botItemActivityMarks: storeBotItemActivityMarks,
      applyBotItemActivityMarks: (patch: Record<string, unknown>) => {
        applyBotItemActivityMarksSpy(patch)
      },
      setWorkspaceUnreadByUser: (...args: unknown[]) => {
        setWorkspaceUnreadByUserSpy(...args)
      },
      acknowledgeAgents: (...args: unknown[]) => {
        acknowledgeAgentsSpy(...args)
      }
    })
  }
}))
vi.mock('@/lib/bot-catalog', () => ({
  openBotHomeTab: (bot: Bot) => openBotHomeTabSpy(bot)
}))
vi.mock('@/lib/bot-hosts', async (importOriginal) => {
  const actual = await importOriginal<typeof BotHostsModule>()
  return {
    ...actual,
    callBotRpc: (...args: unknown[]) => callBotRpcSpy(...args)
  }
})
vi.mock('@/lib/bot-items-seen', () => ({
  markBotItemsSeen: (...args: unknown[]) => markBotItemsSeenSpy(...args),
  readBotItemsSeen: (bot: Bot) => readBotItemsSeenSpy(bot)
}))
vi.mock('@/components/bots/BotRow', () => ({
  openBotFromSidebar: (bot: Bot, cb: () => void) => openBotFromSidebarSpy(bot, cb),
  openBotHomePanelFromSidebar: (bot: Bot, cb: () => void) => openBotHomePanelFromSidebarSpy(bot, cb)
}))
vi.mock('@/components/bots/items/bot-item-open', () => ({
  openBotItem: (bot: Bot, uid: string) => openBotItemSpy(bot, uid)
}))
vi.mock('@/components/bots/bot-session-open', () => ({
  openBotSession: (bot: Bot, chatId: string) => openBotSessionSpy(bot, chatId),
  openWorkspaceChatRow: (bot: Bot, chat: BotChatTreeChat) => openWorkspaceChatRowSpy(bot, chat)
}))
vi.mock('@/components/sidebar/workspace-card/activity/use-worktree-agent-activation', () => ({
  activateWorktreeAgentPane: (...args: unknown[]) => activateWorktreeAgentPaneSpy(...args)
}))
vi.mock('@/lib/workspace/activation/sidebar-worktree-activation', () => ({
  activateWorktreeFromSidebar: (...args: unknown[]) => activateWorktreeFromSidebarSpy(...args)
}))

import {
  clearMinimalSidebarTargetUnread,
  openMinimalSidebarTarget
} from './minimal-sidebar-navigation'
import { createMinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import { buildBotSummaries, buildHostScopedBotPreviewFacts } from './minimal-sidebar-bot-summaries'
import {
  buildDeviceDescriptors,
  buildMinimalSidebarRepoIndex,
  computeOfflineHostIds,
  lookupWorktreeRepo,
  resolveWorktreeHostId
} from './minimal-sidebar-devices'
import { pickPendingAgentPane } from './minimal-sidebar-row-classification'
import { collectChildWorktreeIdentities } from './use-minimal-sidebar-hosts'

function makeBot(
  id: string,
  hostId: ExecutionHostId,
  folderWorkspaceId: string,
  extra: Partial<Bot> = {}
): Bot {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal bot fixture for cross-host tests.
  return {
    id,
    name: id,
    hostId,
    folderWorkspaceId,
    paused: false,
    chatSessionId: null,
    ...extra
  } as unknown as Bot
}

function makeFolder(id: string, isUnread = false): FolderWorkspace {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal folder fixture for host-isolation test.
  return { id, name: id, isUnread } as unknown as FolderWorkspace
}

type Rgb = readonly [number, number, number]

function parseHexColor(hex: string): Rgb {
  const clean = hex.replace('#', '')
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16)
  ]
}

function mixRgb(left: Rgb, right: Rgb, leftPercent: number): Rgb {
  const weight = leftPercent / 100
  return [
    left[0] * weight + right[0] * (1 - weight),
    left[1] * weight + right[1] * (1 - weight),
    left[2] * weight + right[2] * (1 - weight)
  ]
}

function rgbLuminance([r, g, b]: Rgb): number {
  const linear = [r, g, b].map((channel) => {
    const srgb = channel / 255
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!
}

function contrastRatioRgb(fg: Rgb, bg: Rgb): number {
  const l1 = rgbLuminance(fg)
  const l2 = rgbLuminance(bg)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

function parseCssVars(block: string): Record<string, string> {
  const result: Record<string, string> = {}
  const pattern = /(--[a-z0-9-]+):\s*([^;]+);/gi
  for (const match of block.matchAll(pattern)) {
    result[match[1]!] = match[2]!.replace(/\s+/g, ' ').trim()
  }
  return result
}

function splitTopLevelArgs(input: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]
    if (ch === '(') {
      depth += 1
    } else if (ch === ')') {
      depth -= 1
    } else if (ch === ',' && depth === 0) {
      parts.push(input.slice(start, i).trim())
      start = i + 1
    }
  }
  parts.push(input.slice(start).trim())
  return parts
}

function resolveCssRgb(expr: string, tokens: Record<string, string>, depth = 0): Rgb {
  if (depth > 12) {
    throw new Error(`Circular CSS var resolution for ${expr}`)
  }
  const trimmed = expr.trim()
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed)) {
    return parseHexColor(trimmed)
  }
  if (trimmed.startsWith('var(') && trimmed.endsWith(')')) {
    const [varName, fallback] = splitTopLevelArgs(trimmed.slice(4, -1))
    if (varName && tokens[varName] !== undefined) {
      return resolveCssRgb(tokens[varName], tokens, depth + 1)
    }
    if (fallback) {
      return resolveCssRgb(fallback, tokens, depth + 1)
    }
    throw new Error(`Unresolved CSS var ${trimmed}`)
  }
  if (trimmed.startsWith('color-mix(') && trimmed.endsWith(')')) {
    const [, first, second] = splitTopLevelArgs(trimmed.slice(10, -1))
    if (!first || !second) {
      throw new Error(`Invalid color-mix ${trimmed}`)
    }
    const pctMatch = /(.*)\s+(\d+(?:\.\d+)?)%$/.exec(first)
    if (!pctMatch) {
      throw new Error(`Expected percentage on first color-mix arg: ${first}`)
    }
    return mixRgb(
      resolveCssRgb(pctMatch[1]!, tokens, depth + 1),
      resolveCssRgb(second, tokens, depth + 1),
      Number.parseFloat(pctMatch[2]!)
    )
  }
  throw new Error(`Unsupported CSS color expression: ${trimmed}`)
}

describe('minimal-sidebar review regressions (B4-B12 + v2 settle & theme contrast)', () => {
  afterEach(() => {
    vi.clearAllMocks()
    storeBotItemActivityMarks = {}
    readBotItemsSeenSpy.mockReturnValue(10)
  })

  it('admits target Bot Home before opening closed or run chats on both remote and local hosts (B4)', () => {
    const remoteBot = makeBot('cto', 'runtime:mac-mini', 'fw-shared')
    const localBot = makeBot('cto', 'local', 'fw-shared')
    const closedChat: BotChatTreeChat = {
      chatId: 'c-old',
      title: 'Archived topic',
      origin: 'side',
      live: 'idle',
      lastActiveAt: 100,
      unread: false,
      closed: true,
      running: [],
      runningTotal: 0,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0
    }
    const runChat: BotChatTreeChat = {
      ...closedChat,
      chatId: 'c-run',
      closed: false,
      origin: 'automation',
      run: { automationId: 'auto-1', runId: 'run-1' }
    }

    for (const [bot, chat] of [
      [remoteBot, closedChat],
      [localBot, closedChat],
      [localBot, runChat]
    ] as const) {
      const callOrder: string[] = []
      openBotFromSidebarSpy.mockImplementationOnce((_bot, onOpened) => {
        callOrder.push('admit-home')
        onOpened()
        return true
      })
      openWorkspaceChatRowSpy.mockImplementationOnce(() => {
        callOrder.push('open-chat-row')
      })

      openMinimalSidebarTarget({ kind: 'chat', bot, chat }, () => {
        callOrder.push('after-open')
      })

      expect(callOrder).toEqual(['admit-home', 'open-chat-row', 'after-open'])
      expect(openBotFromSidebarSpy).toHaveBeenLastCalledWith(bot, expect.any(Function))
      expect(openWorkspaceChatRowSpy).toHaveBeenLastCalledWith(bot, chat)
    }
  })

  it('opens bot_home directly via openBotHomeTab without bouncing to stale terminal/file tabs and never auto-clears unread on open (#6)', () => {
    const bot = makeBot('cto', 'runtime:mac-mini', 'fw-cto', { chatSessionId: 'sess-home' })
    const afterOpen = vi.fn()
    openMinimalSidebarTarget({ kind: 'bot_home', bot }, afterOpen)

    expect(openBotHomeTabSpy).toHaveBeenCalledWith(bot)
    expect(openBotFromSidebarSpy).not.toHaveBeenCalled()
    expect(setWorkspaceUnreadByUserSpy).not.toHaveBeenCalled()
    expect(acknowledgeAgentsSpy).not.toHaveBeenCalled()
    expect(callBotRpcSpy).not.toHaveBeenCalled()
    expect(afterOpen).toHaveBeenCalledTimes(1)
  })

  it('guards item cursor advance against pagination/unlanded reads (#1), acks per-pane chat turns without clobbering sibling unread topics (#2), and blocks needs_you/failed/working', () => {
    const bot = makeBot('cto', 'runtime:mac-mini', 'fw-cto', { chatSessionId: 'sess-home' })
    const botKey = botRefKey(bot)
    const liveCache = createMinimalSidebarLiveBotCache()

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal BotItem fixtures for settle tests.
    const doneItem = {
      uid: 'item-done',
      status: 'done',
      othersLastEventId: 'e12'
    } as unknown as BotItem
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal unread needs_you BotItem fixture.
    const pendingItem = {
      uid: 'item-needs',
      status: 'needs_you',
      othersLastEventId: 'e15'
    } as unknown as BotItem

    // #1a: Unlanded / stale read (current: false) writes item mark only and does NOT advance bot cursor.
    liveCache.setItems(botKey, { items: [doneItem], seenEventId: 'e10', current: false })
    clearMinimalSidebarTargetUnread(
      { kind: 'item', bot, uid: doneItem.uid, item: doneItem },
      { status: 'done_unread', unread: true, liveCache }
    )
    expect(applyBotItemActivityMarksSpy).toHaveBeenCalledWith({
      [`${botKey}\u0000item-done`]: { seen: 12 }
    })
    expect(markBotItemsSeenSpy).not.toHaveBeenCalled()

    // #1b: Paginated list with nextClosedCursor writes item mark only and does NOT advance bot cursor.
    vi.clearAllMocks()
    liveCache.setItems(botKey, {
      items: [doneItem],
      seenEventId: 'e10',
      nextClosedCursor: 'cursor-page-2',
      current: true
    })
    clearMinimalSidebarTargetUnread(
      { kind: 'item', bot, uid: doneItem.uid, item: doneItem },
      { status: 'done_unread', unread: true, liveCache }
    )
    expect(applyBotItemActivityMarksSpy).toHaveBeenCalledTimes(1)
    expect(markBotItemsSeenSpy).not.toHaveBeenCalled()

    // #1c: Another unread needs_you item blocks advancing bot cursor.
    vi.clearAllMocks()
    liveCache.setItems(botKey, {
      items: [doneItem, pendingItem],
      seenEventId: 'e10',
      current: true
    })
    clearMinimalSidebarTargetUnread(
      { kind: 'item', bot, uid: doneItem.uid, item: doneItem },
      { status: 'done_unread', unread: true, liveCache }
    )
    expect(applyBotItemActivityMarksSpy).toHaveBeenCalledTimes(1)
    expect(markBotItemsSeenSpy).not.toHaveBeenCalled()

    // #1d: Fresh complete list (current: true, no nextClosedCursor) with all tracked items read advances cursor.
    vi.clearAllMocks()
    liveCache.setItems(botKey, { items: [doneItem], seenEventId: 'e10', current: true })
    clearMinimalSidebarTargetUnread(
      { kind: 'item', bot, uid: doneItem.uid, item: doneItem },
      { status: 'done_unread', unread: true, liveCache }
    )
    expect(applyBotItemActivityMarksSpy).toHaveBeenCalledTimes(1)
    expect(markBotItemsSeenSpy).toHaveBeenCalledWith(bot, 'e12')

    // #2a: Topic chat settle acks its own turnDone.paneKey + bots.chats.seen + optimistic cache (no workspace clear).
    vi.clearAllMocks()
    const unreadHomeChat: BotChatTreeChat = {
      chatId: 'sess-home',
      title: 'Home chat',
      origin: 'home',
      live: 'idle',
      lastActiveAt: 1_000,
      unread: true,
      unseen: true,
      turnDone: { paneKey: 'chat:sess-home', at: 1_000 },
      closed: false,
      running: [],
      runningTotal: 0,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0
    }
    const unreadTopicChat: BotChatTreeChat = {
      ...unreadHomeChat,
      chatId: 'sess-topic',
      title: 'Topic chat',
      origin: 'side',
      turnDone: { paneKey: 'chat:sess-topic', at: 1_050 }
    }
    liveCache.setChats(botKey, [unreadHomeChat, unreadTopicChat])

    clearMinimalSidebarTargetUnread(
      { kind: 'chat', bot, chat: unreadTopicChat },
      { status: 'done_unread', unread: true, liveCache }
    )
    expect(acknowledgeAgentsSpy).toHaveBeenCalledWith(['chat:sess-topic'], undefined, 'explicit')
    expect(callBotRpcSpy).toHaveBeenCalledWith(bot, 'bots.chats.seen', {
      sessionIds: ['sess-topic']
    })
    expect(setWorkspaceUnreadByUserSpy).not.toHaveBeenCalled()
    expect(liveCache.getSnapshot().chatsByBotKey.get(botKey)?.[1]?.unread).toBe(false)
    expect(liveCache.getSnapshot().chatsByBotKey.get(botKey)?.[0]?.unread).toBe(true)

    // #2b: Settling Home chat while another Topic chat is STILL unread acks ONLY Home pane and skips blanket workspace clear.
    vi.clearAllMocks()
    liveCache.setChats(botKey, [unreadHomeChat, unreadTopicChat])
    clearMinimalSidebarTargetUnread(
      { kind: 'chat', bot, chat: unreadHomeChat },
      { status: 'done_unread', unread: true, liveCache }
    )
    expect(acknowledgeAgentsSpy).toHaveBeenCalledWith(['chat:sess-home'], undefined, 'explicit')
    expect(callBotRpcSpy).toHaveBeenCalledWith(bot, 'bots.chats.seen', {
      sessionIds: ['sess-home']
    })
    expect(setWorkspaceUnreadByUserSpy).not.toHaveBeenCalled()
    expect(liveCache.getSnapshot().chatsByBotKey.get(botKey)?.[1]?.unread).toBe(true)

    // #2c: Settling Home chat when NO other unread chat remains clears workspace unread too.
    vi.clearAllMocks()
    liveCache.setChats(botKey, [
      unreadHomeChat,
      { ...unreadTopicChat, unread: false, unseen: false }
    ])
    clearMinimalSidebarTargetUnread(
      { kind: 'chat', bot, chat: unreadHomeChat },
      { status: 'done_unread', unread: true, liveCache }
    )
    expect(acknowledgeAgentsSpy).toHaveBeenCalledWith(['chat:sess-home'], undefined, 'explicit')
    expect(setWorkspaceUnreadByUserSpy).toHaveBeenCalledWith(
      'folder:fw-cto',
      false,
      'runtime:mac-mini'
    )

    // #2d: Worktree target clears workspace unread on host.
    vi.clearAllMocks()
    clearMinimalSidebarTargetUnread(
      { kind: 'worktree', worktreeId: 'repo::wt-1', hostId: 'runtime:mac-mini' },
      { status: 'done_unread', unread: true, liveCache }
    )
    expect(setWorkspaceUnreadByUserSpy).toHaveBeenCalledWith(
      'repo::wt-1',
      false,
      'runtime:mac-mini'
    )

    // Safety guard: never clears unread for needs_you, failed, or working rows.
    vi.clearAllMocks()
    for (const blockedStatus of ['needs_you', 'failed', 'working'] as const) {
      clearMinimalSidebarTargetUnread(
        { kind: 'item', bot, uid: doneItem.uid, item: doneItem },
        { status: blockedStatus, unread: true, liveCache }
      )
      clearMinimalSidebarTargetUnread(
        { kind: 'chat', bot, chat: unreadHomeChat },
        { status: blockedStatus, unread: true, liveCache }
      )
      clearMinimalSidebarTargetUnread(
        { kind: 'bot_home', bot },
        { status: blockedStatus, unread: true, liveCache }
      )
      clearMinimalSidebarTargetUnread(
        { kind: 'worktree', worktreeId: 'repo::wt-1', hostId: 'local' },
        { status: blockedStatus, unread: true, liveCache }
      )
    }
    expect(applyBotItemActivityMarksSpy).not.toHaveBeenCalled()
    expect(markBotItemsSeenSpy).not.toHaveBeenCalled()
    expect(acknowledgeAgentsSpy).not.toHaveBeenCalled()
    expect(callBotRpcSpy).not.toHaveBeenCalled()
    expect(setWorkspaceUnreadByUserSpy).not.toHaveBeenCalled()
  })

  it('picks the highest-priority pending agent pane and opens it via activateWorktreeAgentPane (B7)', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal DashboardAgentRow fixtures for priority selection.
    const rows = [
      {
        paneKey: 'tab-1:leaf-done',
        tab: { id: 'tab-1' },
        state: 'done',
        entry: { state: 'done', interrupted: true }
      },
      {
        paneKey: 'tab-2:leaf-failed',
        tab: { id: 'tab-2' },
        state: 'done',
        entry: { state: 'done', mainAgent: { state: 'done', outcome: 'failure' } }
      },
      {
        paneKey: 'subagent:child',
        activationPaneKey: 'tab-3:leaf-perm',
        tab: { id: 'tab-3' },
        state: 'blocked',
        entry: { state: 'blocked' }
      }
    ] as unknown as DashboardAgentRow[]

    const picked = pickPendingAgentPane(rows)
    expect(picked).toEqual({ tabId: 'tab-3', paneKey: 'tab-3:leaf-perm' })

    const onAfterOpen = vi.fn()
    openMinimalSidebarTarget(
      {
        kind: 'worktree',
        worktreeId: 'repo::wt-1',
        hostId: 'ssh:prod-box',
        agentPane: picked
      },
      onAfterOpen
    )

    expect(activateWorktreeAgentPaneSpy).toHaveBeenCalledWith(
      'repo::wt-1',
      'tab-3',
      'tab-3:leaf-perm',
      'ssh:prod-box',
      { revealInSidebar: false }
    )
    expect(activateWorktreeFromSidebarSpy).not.toHaveBeenCalled()
    expect(onAfterOpen).toHaveBeenCalledTimes(1)
  })

  it('resolves legacy SSH worktrees, paired-HUB nested SSH repos, and isolates same-ID repos across hosts (B5 + B12)', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Repo fixtures for cross-host repo index.
    const repos = [
      { id: 'repo-ssh', displayName: 'Prod API', connectionId: 'prod-box' },
      { id: 'repo-twin', displayName: 'Local Orca', executionHostId: 'local' },
      { id: 'repo-twin', displayName: 'Remote Orca', executionHostId: 'runtime:mac-mini' },
      { id: 'repo-hub', displayName: 'Hub Local', executionHostId: 'runtime:hub-1' },
      {
        id: 'repo-hub',
        displayName: 'Hub Nested SSH',
        executionHostId: 'runtime:hub-1',
        connectionId: 'ssh-node-a'
      },
      { id: 'repo-hub-only', displayName: 'Hub Runtime Repo', executionHostId: 'runtime:hub-2' }
    ] as unknown as Repo[]

    const repoIndex = buildMinimalSidebarRepoIndex(repos)

    expect(resolveWorktreeHostId({ hostId: undefined, repoId: 'repo-ssh' }, repoIndex)).toBe(
      'ssh:prod-box'
    )
    expect(
      lookupWorktreeRepo({ hostId: 'local', repoId: 'repo-twin' }, 'local', repoIndex)?.displayName
    ).toBe('Local Orca')
    expect(
      lookupWorktreeRepo(
        { hostId: 'runtime:mac-mini', repoId: 'repo-twin' },
        'runtime:mac-mini',
        repoIndex
      )?.displayName
    ).toBe('Remote Orca')
    expect(
      lookupWorktreeRepo(
        { hostId: 'ssh:ssh-node-a', repoId: 'repo-hub', runtimeOwnerEnvironmentId: 'hub-1' },
        'ssh:ssh-node-a',
        repoIndex
      )?.displayName
    ).toBe('Hub Nested SSH')
    expect(
      lookupWorktreeRepo(
        { hostId: 'ssh:ssh-node-b', repoId: 'repo-hub-only', runtimeOwnerEnvironmentId: 'hub-2' },
        'ssh:ssh-node-b',
        repoIndex
      )?.displayName
    ).toBe('Hub Runtime Repo')
    expect(
      lookupWorktreeRepo(
        { hostId: 'ssh:ssh-node-b', repoId: 'repo-hub-only', runtimeOwnerEnvironmentId: 'hub-1' },
        'ssh:ssh-node-b',
        repoIndex
      )
    ).toBeUndefined()
  })

  it('isolates child lineage and bot home statuses across hosts sharing identical IDs (B6)', () => {
    const repoIndex = buildMinimalSidebarRepoIndex([])
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal twin worktree fixtures on local vs remote host.
    const localWt = {
      id: 'repo::twin',
      repoId: 'r1',
      hostId: 'local',
      instanceId: 'inst-1'
    } as unknown as Worktree
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal twin worktree fixture on remote host.
    const remoteWt = {
      id: 'repo::twin',
      repoId: 'r1',
      hostId: 'runtime:mac-mini',
      instanceId: 'inst-1'
    } as unknown as Worktree

    const children = collectChildWorktreeIdentities({
      childrenByParent: new Map(),
      worktreeLineageById: {
        'repo::twin': {
          worktreeId: 'repo::twin',
          worktreeInstanceId: 'inst-1',
          parentWorktreeId: 'repo::parent',
          parentWorktreeInstanceId: 'inst-parent',
          origin: 'manual',
          capture: { source: 'manual-action', confidence: 'explicit' },
          createdAt: 1
        }
      },
      workspaceLineageByChildKey: {},
      allWorktrees: [localWt, remoteWt],
      repoIndex
    })

    expect(children.has(composeWorktreeHostIdentity('local', 'repo::twin'))).toBe(true)
    expect(children.has(composeWorktreeHostIdentity('runtime:mac-mini', 'repo::twin'))).toBe(false)

    const localBot = makeBot('cto', 'local', 'fw-shared')
    const remoteBot = makeBot('cto', 'runtime:mac-mini', 'fw-shared')
    const previews = buildHostScopedBotPreviewFacts({
      pairs: [
        { bot: localBot, home: makeFolder('fw-shared', false) },
        { bot: remoteBot, home: makeFolder('fw-shared', false) }
      ],
      statusWorkersByHome: [[], []],
      statusByWorktreeIdentity: new Map([
        [composeWorktreeHostIdentity('local', 'folder:fw-shared'), 'inactive'],
        [composeWorktreeHostIdentity('runtime:mac-mini', 'folder:fw-shared'), 'permission']
      ]),
      repoIndex
    })

    expect(previews.get(botRefKey(localBot))?.status).toBe('inactive')
    expect(previews.get(botRefKey(remoteBot))?.status).toBe('permission')

    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal worker worktree fixture.
    const workerWt = { id: 'repo::worker-1', repoId: 'r1', hostId: 'local' } as unknown as Worktree
    const workerPreviews = buildHostScopedBotPreviewFacts({
      pairs: [{ bot: localBot, home: makeFolder('fw-shared', false) }],
      statusWorkersByHome: [[workerWt]],
      statusByWorktreeIdentity: new Map([
        [composeWorktreeHostIdentity('local', 'folder:fw-shared'), 'inactive'],
        [composeWorktreeHostIdentity('local', 'repo::worker-1'), 'permission']
      ]),
      repoIndex
    })
    const [summary] = buildBotSummaries({
      orderedBots: [localBot],
      botMetaSnapshot: '0:0:0',
      previewByBotKey: workerPreviews,
      activeSelection: {
        activeWorktreeId: null,
        activeWorkspaceExecutionHostId: null,
        activeSessionId: null,
        activeSessionWorkspaceId: null,
        activeSessionHostId: null
      },
      hostLabels: new Map(),
      localDeviceLabel: 'Local',
      offlineHostIds: new Set()
    })
    expect(summary?.fallbackStatus).toBe('needs_you')
    expect(summary?.homeStatus).toBe('idle')
  })

  it('lists configured direct SSH targets with zero worktrees and tracks live SSH connection status (B8)', () => {
    const sshTargetLabels = new Map<string, string>([
      ['prod-box', 'Prod SSH'],
      ['staging-box', 'Staging SSH'],
      ['runtime-ssh-internal', 'Hidden VM'],
      ['machine-internal', 'Hidden Machine']
    ])
    const sshConnectionStates = new Map([
      ['prod-box', { status: 'connected' as const }],
      ['staging-box', { status: 'disconnected' as const }]
    ])

    const offlineHostIds = computeOfflineHostIds({
      distinctHostIds: ['local', 'ssh:prod-box', 'ssh:staging-box'],
      isRuntimeDisconnected: () => false,
      isBotHostOffline: () => false,
      sshConnectionStates
    })
    expect(offlineHostIds.has('ssh:prod-box')).toBe(false)
    expect(offlineHostIds.has('ssh:staging-box')).toBe(true)

    const descriptors = buildDeviceDescriptors({
      environments: [],
      sshTargetLabels,
      bots: [],
      worktrees: [],
      repoIndex: buildMinimalSidebarRepoIndex([]),
      hostLabels: new Map(),
      offlineHostIds,
      localDeviceLabel: 'Local'
    })

    expect(descriptors.map((d) => ({ id: d.id, label: d.label, online: d.online }))).toEqual([
      { id: 'local', label: 'Local', online: true },
      { id: 'ssh:prod-box', label: 'Prod SSH', online: true },
      { id: 'ssh:staging-box', label: 'Staging SSH', online: false }
    ])
  })

  it('derives all surfaces from Orca native theme tokens and meets WCAG AA (>= 4.5:1) over Orca light/dark themes', () => {
    const css = readFileSync(resolve(__dirname, 'minimal-sidebar.css'), 'utf8')
    const mainCss = readFileSync(resolve(__dirname, '../../assets/main.css'), 'utf8')

    const lightRootBlock = /\.orca-ms-root\s*\{([^}]*)\}/.exec(css)?.[1]
    const darkRootBlock = /\.dark \.orca-ms-root\s*\{([^}]*)\}/.exec(css)?.[1]
    const peekBlock = /\.orca-ms-peek\s*\{([^}]*)\}/.exec(css)?.[1]
    if (!lightRootBlock || !darkRootBlock || !peekBlock) {
      throw new Error('Expected .orca-ms-root, .dark .orca-ms-root, and .orca-ms-peek blocks')
    }

    // Native Orca theme derivation checks (Requirement 4).
    const compactLightRoot = lightRootBlock.replace(/\s+/g, '')
    const compactDarkRoot = darkRootBlock.replace(/\s+/g, '')
    const compactPeek = peekBlock.replace(/\s+/g, '')
    expect(compactLightRoot).toContain('var(--worktree-sidebar')
    expect(compactLightRoot).toContain('var(--worktree-sidebar-foreground')
    expect(compactLightRoot).toContain('var(--worktree-sidebar-accent')
    expect(compactLightRoot).toContain('var(--worktree-sidebar-border')
    expect(compactDarkRoot).toContain('var(--worktree-sidebar')
    expect(compactDarkRoot).toContain('var(--worktree-sidebar-foreground')
    expect(compactPeek).toContain('var(--floating-surface')
    expect(compactPeek).toContain('var(--floating-border')
    expect(compactPeek).toContain('var(--popover-foreground')

    const offlinePillRule = /\.orca-ms-dev-pill\.is-offline\s*\{([^}]*)\}/.exec(css)?.[1]
    expect(offlinePillRule).not.toContain('opacity')
    expect(offlinePillRule).toContain('--ms-offline')

    const mainLightMatch = /:root\s*\{([^}]*--worktree-sidebar:[^}]*)\}/.exec(mainCss)?.[1]
    const mainDarkMatch = /\.dark\s*\{([^}]*--worktree-sidebar:[^}]*)\}/.exec(mainCss)?.[1]
    if (!mainLightMatch || !mainDarkMatch) {
      throw new Error('Expected :root and .dark theme blocks in main.css')
    }
    const nativeLight = parseCssVars(mainLightMatch)
    const nativeDark = parseCssVars(mainDarkMatch)
    // Dark-blue accent palette from ThemeSelection.fixture.tsx:20-47 (#222429 / #293F65).
    const nativeDarkBlue: Record<string, string> = {
      ...nativeDark,
      '--background': '#222429',
      '--foreground': '#D1D3DA',
      '--card': '#26282D',
      '--ring': '#4781EE',
      '--worktree-sidebar': '#222429',
      '--worktree-sidebar-foreground': '#D1D3DA',
      '--worktree-sidebar-border': '#3A3E46',
      '--worktree-sidebar-ring': '#4781EE',
      '--worktree-sidebar-accent': '#293F65',
      '--worktree-sidebar-accent-foreground': '#D1D3DA'
    }

    for (const [label, nativeTokens, msTokens] of [
      ['light', nativeLight, parseCssVars(lightRootBlock)],
      ['dark', nativeDark, parseCssVars(darkRootBlock)],
      ['dark-blue', nativeDarkBlue, parseCssVars(darkRootBlock)]
    ] as const) {
      const merged = { ...nativeTokens, ...msTokens }
      const surfaces = [
        '--ms-sidebar',
        '--ms-surface-2',
        '--ms-canvas',
        '--ms-selected-bg',
        '--ms-drawer-bg'
      ].map((name) => [name, resolveCssRgb(merged[name]!, merged)] as const)
      const inks = ['--ms-ink', '--ms-ink-2', '--ms-muted', '--ms-faint', '--ms-offline'].map(
        (name) => [name, resolveCssRgb(merged[name]!, merged)] as const
      )
      for (const [inkName, inkRgb] of inks) {
        for (const [surfaceName, surfaceRgb] of surfaces) {
          const ratio = contrastRatioRgb(inkRgb, surfaceRgb)
          expect(ratio, `${label} ${inkName} on ${surfaceName}`).toBeGreaterThanOrEqual(4.5)
        }
      }
      // #8: Focus ring meets WCAG 2.1 SC 1.4.11 non-text contrast (>= 3:1) on every surface.
      const focusRingRgb = resolveCssRgb(merged['--ms-focus-ring']!, merged)
      for (const [surfaceName, surfaceRgb] of surfaces) {
        expect(
          contrastRatioRgb(focusRingRgb, surfaceRgb),
          `${label} --ms-focus-ring on ${surfaceName}`
        ).toBeGreaterThanOrEqual(3)
      }
      for (const tone of ['yellow', 'green', 'blue', 'red'] as const) {
        const textRgb = resolveCssRgb(merged[`--mo-${tone}-text`]!, merged)
        const bgRgb = resolveCssRgb(merged[`--mo-${tone}-bg`]!, merged)
        expect(
          contrastRatioRgb(textRgb, bgRgb),
          `${label} --mo-${tone}-text on --mo-${tone}-bg`
        ).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})
