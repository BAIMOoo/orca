import { stampBotHost } from '@/lib/bot-catalog-snapshot'
import { botRefKey } from '@/lib/bot-hosts'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import type { BotChatTreeChat, BotChatTreeWorker } from '../../../../shared/bots/bot-chat-tree'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { TerminalLayoutSnapshot } from '../../../../shared/workspace-layout/terminal-tab-types'
import { buildBotViewGroups } from './minimal-sidebar-bot-groups'
import { buildProjectTreeView } from './minimal-sidebar-project-tree'
import { assembleBotConversationRows } from './minimal-sidebar-rows'
import {
  buildMinimalTabStatusIndex,
  lookupMinimalTabStatus,
  type MinimalSidebarTabStatusIndex,
  type MinimalTabStatusTab,
  type MinimalTabStatusTabType
} from './minimal-sidebar-tab-status'
import type {
  MinimalSidebarBotSummary,
  MinimalSidebarRow,
  MinimalSidebarStatus
} from './minimal-sidebar-types'

export const FIXED_NOW = 1_700_000_100_000
const ROW_LABELS = {
  localDevice: 'Local',
  homeChat: 'Home Chat',
  untitledChat: 'New chat',
  botHomeSummary: 'Bot home conversation'
} as const
const EMPTY_ACTIVE = {
  activeWorktreeId: null,
  activeWorkspaceExecutionHostId: null,
  selectedTabId: null,
  activeSessionId: null,
  activeSessionWorkspaceId: null,
  activeSessionHostId: null
} as const

export type TypedTab = MinimalTabStatusTab & { contentType: MinimalTabStatusTabType }
export type LayoutMap = Readonly<Record<string, Pick<TerminalLayoutSnapshot, 'root'> | undefined>>

export const chatTab = (
  id: string,
  entityId: string,
  worktreeId: string,
  host: ExecutionHostId | null = 'local'
): TypedTab => ({
  id,
  entityId,
  worktreeId,
  contentType: 'agent-session',
  ...(host ? { executionHostId: host } : {})
})

export const termTab = (
  id: string,
  entityId: string,
  worktreeId: string,
  host: ExecutionHostId | null = 'local'
): TypedTab => ({
  id,
  entityId,
  worktreeId,
  contentType: 'terminal',
  ...(host ? { executionHostId: host } : {})
})

export const statusOf = (index: MinimalSidebarTabStatusIndex, tab: TypedTab) =>
  lookupMinimalTabStatus(index, tab.worktreeId, tab.contentType, tab.id, tab.entityId)

export const makeBot = (id: string, hostId: ExecutionHostId = 'local'): Bot => {
  const bot = makeTestBot({
    id,
    name: id,
    folderWorkspaceId: `fw-${id}`,
    chatSessionId: `home-${id}`
  })
  return hostId === 'local' ? bot : stampBotHost(hostId, bot)
}

export const makeBotSummary = (bot: Bot): MinimalSidebarBotSummary => ({
  botKey: botRefKey(bot),
  bot,
  name: bot.name,
  hostId: bot.hostId,
  hostLabel: bot.hostId === 'local' ? 'Local' : bot.hostId,
  offline: false,
  sidebarIndex: 0,
  listedNeedsOwner: 0,
  fallbackStatus: 'idle',
  homeStatus: 'idle',
  fallbackUnread: false,
  active: true
})

export const makeChat = (
  overrides: Partial<BotChatTreeChat> & { chatId: string }
): BotChatTreeChat => ({
  title: overrides.chatId,
  origin: 'side',
  live: 'idle',
  lastActiveAt: FIXED_NOW - 1_000,
  unread: false,
  closed: false,
  running: [],
  runningTotal: 0,
  finished: [],
  finishedTotal: 0,
  failedTotal: 0,
  ...overrides
})

export const makeWorker = (
  overrides: Partial<BotChatTreeWorker> & { key: string }
): BotChatTreeWorker => ({
  title: overrides.key,
  state: 'running',
  startedAt: FIXED_NOW - 2_000,
  ...overrides
})

export const assembleTestBotRows = (
  summary: MinimalSidebarBotSummary,
  chats: readonly BotChatTreeChat[],
  entries?: ReadonlyMap<string, AgentStatusEntry>
) =>
  assembleBotConversationRows({
    bots: [summary],
    homeByBotKey: new Map(),
    itemsByBotKey: new Map(),
    liveItemBotKeys: new Set(),
    botSeenCursorByBotKey: new Map(),
    botItemActivityMarks: {},
    chatsByBotKey: new Map([[summary.botKey, [...chats]]]),
    liveChatBotKeys: new Set([summary.botKey]),
    agentEntriesByBotKey: entries ? new Map([[summary.botKey, entries]]) : undefined,
    active: EMPTY_ACTIVE,
    labels: ROW_LABELS,
    now: FIXED_NOW
  })

export function makeSessionRow(o: {
  id: string
  worktreeId: string
  hostId: ExecutionHostId
  tabId: string
  paneKey: string
  sessionId: string | null
  isStructuredChat: boolean
  status: MinimalSidebarStatus
  unread?: boolean
  settledState?: MinimalSidebarRow['settledState']
  activityEventAt?: number
  completionEvidence?: MinimalSidebarRow['completionEvidence']
  projectKey?: string
}): MinimalSidebarRow {
  return {
    id: o.id,
    settlementKey: o.id,
    kind: 'session',
    ...(o.projectKey ? { projectKey: o.projectKey } : {}),
    botKey: null,
    botId: null,
    botName: null,
    hostId: o.hostId,
    hostLabel: 'Local',
    title: o.id,
    summary: '',
    status: o.status,
    ...(o.settledState ? { settledState: o.settledState } : {}),
    ...(o.activityEventAt !== undefined ? { activityEventAt: o.activityEventAt } : {}),
    ...(o.completionEvidence ? { completionEvidence: o.completionEvidence } : {}),
    unread: o.unread ?? o.status === 'done_unread',
    lastActivityAt: FIXED_NOW - 500,
    repoName: 'Repo',
    branch: 'main',
    path: '/work/repo',
    selected: false,
    target: {
      kind: 'session',
      worktreeId: o.worktreeId,
      hostId: o.hostId,
      tabId: o.tabId,
      paneKey: o.paneKey,
      sessionId: o.sessionId,
      isStructuredChat: o.isStructuredChat
    }
  }
}

export const chatRow = (
  tab: TypedTab,
  hostId: ExecutionHostId,
  status: MinimalSidebarStatus,
  extra?: Partial<
    Pick<
      MinimalSidebarRow,
      'unread' | 'settledState' | 'activityEventAt' | 'completionEvidence' | 'projectKey'
    >
  >
): MinimalSidebarRow =>
  makeSessionRow({
    id: `session:${hostId}\u0000${tab.entityId}`,
    worktreeId: tab.worktreeId,
    hostId,
    tabId: tab.id,
    paneKey: chatPaneKey(tab.entityId),
    sessionId: tab.entityId,
    isStructuredChat: true,
    status,
    ...extra
  })

export const makeRunRow = (o: {
  id: string
  bot: Bot
  worktreeId: string
  paneKey: string
  status: MinimalSidebarStatus
  runId: string
  lastActiveAt?: number
}): MinimalSidebarRow => ({
  id: o.id,
  kind: 'chat',
  origin: 'automation',
  botKey: botRefKey(o.bot),
  botId: o.bot.id,
  botName: o.bot.name,
  hostId: o.bot.hostId,
  hostLabel: o.bot.hostId,
  title: 'Run',
  summary: '',
  status: o.status,
  unread: false,
  lastActivityAt: o.lastActiveAt ?? FIXED_NOW,
  repoName: '',
  branch: '',
  path: '/srv/repo',
  selected: false,
  target: {
    kind: 'chat',
    bot: o.bot,
    chat: makeChat({
      chatId: `run-chat-${o.runId}`,
      origin: 'automation',
      live: o.status === 'working' ? 'replying' : 'idle',
      lastActiveAt: o.lastActiveAt ?? FIXED_NOW,
      run: { automationId: 'auto-1', runId: o.runId, worktreeId: o.worktreeId, paneKey: o.paneKey }
    })
  }
})

export const indexRows = (
  activeRows: readonly MinimalSidebarRow[],
  unifiedTabsByWorktree: Readonly<Record<string, readonly MinimalTabStatusTab[]>>,
  opts?: {
    settledRows?: readonly MinimalSidebarRow[]
    terminalLayoutsByTabId?: LayoutMap
    ownerState?: Parameters<typeof buildMinimalTabStatusIndex>[0]['ownerState']
  }
) =>
  buildMinimalTabStatusIndex({
    activeRows,
    settledRows: opts?.settledRows ?? [],
    unifiedTabsByWorktree,
    terminalLayoutsByTabId: opts?.terminalLayoutsByTabId,
    ownerState: opts?.ownerState ?? {}
  })

export function projectAndIndex(args: {
  sessionRows?: readonly MinimalSidebarRow[]
  botRows?: readonly MinimalSidebarRow[]
  bots?: readonly MinimalSidebarBotSummary[]
  unifiedTabsByWorktree: Readonly<Record<string, readonly MinimalTabStatusTab[]>>
  terminalLayoutsByTabId?: LayoutMap
  settlement?: Parameters<typeof buildProjectTreeView>[0]['settlement']
}) {
  const bots = args.bots ?? []
  const botRows = args.botRows ?? []
  const tree = buildProjectTreeView({
    catalog: [],
    sessionRows: args.sessionRows ?? [],
    botRows,
    bots,
    boundProjectKeysByBotKey: new Map(),
    closedSessions: [],
    hostLabels: new Map([['local', 'Local']]),
    localDeviceLabel: 'Local',
    activeDevice: 'all',
    query: '',
    now: FIXED_NOW,
    settlement: args.settlement,
    projectedBots: bots.length
      ? buildBotViewGroups(bots, botRows, { activeDevice: 'all', query: '', now: FIXED_NOW })
      : undefined
  })
  return {
    tree,
    index: buildMinimalTabStatusIndex({
      activeRows: tree.allScopedActiveRows,
      settledRows: tree.settledRows,
      unifiedTabsByWorktree: args.unifiedTabsByWorktree,
      terminalLayoutsByTabId: args.terminalLayoutsByTabId,
      sessionTabBindingsBySettlementKey: tree.sessionTabBindingsBySettlementKey,
      ownerState: {}
    })
  }
}
