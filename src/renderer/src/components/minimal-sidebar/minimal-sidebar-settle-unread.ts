import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { isAgentSubjectUnread } from '@/attention/agent-attention-acknowledgement'
import { isBotItemsReadCurrent } from '@/components/bots/items/use-bot-items'
import { botRefKey, callBotRpc } from '@/lib/bot-hosts'
import { markBotItemsSeen, readBotItemsSeen } from '@/lib/bot-items-seen'
import { isExecutionHostForWorktree } from '@/lib/workspace/ownership/qualified-worktree-execution-owner'
import { getAgentPaneExecutionHost } from '@/store/slices/agent-status/pane-authority/agent-pane-execution-host'
import { workspaceAgentPaneKeys } from '@/store/slices/workspace-attention/workspace-agent-pane-index'
import {
  paneKeyTabId,
  workspaceMarkerTabs
} from '@/store/slices/workspace-attention/workspace-live-markers'
import {
  workspaceMarkerPaneKeysForHost,
  workspaceMarkerTabIdsForHost
} from '@/store/slices/workspace-attention/workspace-marker-host'
import {
  botItemMarkKey,
  botItemOthersLast,
  readBotItemMark,
  readBotItemMarkPatch,
  type BotItemActivityMarks
} from '@/components/activity/inbox/activity-inbox-bot-item-marks'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { Bot } from '../../../../shared/bot-types'
import { botItemEventId, parseBotItemEventId } from '../../../../shared/bots/bot-items'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { isMinimalBotItemUnread } from './minimal-sidebar-row-classification'
import type { MinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import type { MinimalSidebarStatus, MinimalSidebarTarget } from './minimal-sidebar-types'

const EMPTY_RECORD: Record<string, never> = {}

export type MinimalSidebarMarkReadOptions = {
  readonly status: MinimalSidebarStatus
  readonly unread?: boolean
  readonly liveCache?: MinimalSidebarLiveBotCache
}

function hasOtherUnacknowledgedHomePanes(
  store: AppState,
  workspaceId: string,
  executionHostId: ExecutionHostId,
  selfPaneKeys: ReadonlySet<string>
): boolean {
  if (
    !store.tabsByWorktree ||
    !store.unifiedTabsByWorktree ||
    !store.terminalLayoutsByTabId ||
    !store.ptyIdsByTabId
  ) {
    return false
  }
  const unreadTabs = store.unreadTerminalTabs ?? EMPTY_RECORD
  if (Object.keys(unreadTabs).length > 0) {
    const hostTabIds = workspaceMarkerTabIdsForHost(store, workspaceId, executionHostId)
    for (const tab of workspaceMarkerTabs(store, workspaceId)) {
      if (tab.sessionId !== null && selfPaneKeys.has(chatPaneKey(tab.sessionId))) {
        continue
      }
      if (unreadTabs[tab.id] && hostTabIds.has(tab.id)) {
        return true
      }
    }
  }
  const unreadCompletions = store.unreadAgentCompletionPanes ?? EMPTY_RECORD
  const completionKeys = Object.keys(unreadCompletions)
  if (completionKeys.length > 0) {
    const hostCompletions = workspaceMarkerPaneKeysForHost(
      store,
      workspaceId,
      executionHostId,
      completionKeys
    )
    if ([...hostCompletions].some((paneKey) => !selfPaneKeys.has(paneKey))) {
      return true
    }
  }
  if (!store.agentStatusByPaneKey?.size) {
    return false
  }
  const tabsById = new Map((store.tabsByWorktree[workspaceId] ?? []).map((tab) => [tab.id, tab]))
  const stampedHosts = new Map(
    (store.unifiedTabsByWorktree[workspaceId] ?? [])
      .filter((tab) => tab.contentType === 'terminal')
      .map((tab) => [tab.entityId, tab.executionHostId])
  )
  const turnRecords = {
    liveTurns: store.agentStatusByPaneKey,
    acknowledgedTurnStartedAt: store.acknowledgedAgentsByPaneKey ?? EMPTY_RECORD
  }
  for (const paneKey of workspaceAgentPaneKeys(store, workspaceId)) {
    if (selfPaneKeys.has(paneKey)) {
      continue
    }
    const entry = store.agentStatusByPaneKey.get(paneKey)
    const tabId = paneKeyTabId(paneKey)
    const paneHost = getAgentPaneExecutionHost(
      store,
      paneKey,
      entry,
      tabId ? tabsById.get(tabId)?.ptyId : undefined,
      tabId ? stampedHosts.get(tabId) : undefined
    )
    if (!isExecutionHostForWorktree(store, workspaceId, executionHostId, paneHost)) {
      continue
    }
    if (
      Boolean(unreadCompletions[paneKey]) ||
      Boolean(store.manuallyUnreadTurnsByPaneKey?.[paneKey]) ||
      isAgentSubjectUnread(turnRecords, paneKey)
    ) {
      return true
    }
  }
  return false
}

function markDoneItemRead(
  target: Extract<MinimalSidebarTarget, { kind: 'item' }>,
  liveCache?: MinimalSidebarLiveBotCache
): void {
  const store = useAppStore.getState()
  const key = botItemMarkKey(target.bot, target.item)
  const nextMark = readBotItemMarkPatch(store.botItemActivityMarks[key], target.item)
  store.applyBotItemActivityMarks({ [key]: nextMark })

  const botKey = botRefKey(target.bot)
  const snapshot = liveCache?.getSnapshot()
  if (!snapshot?.liveItemBotKeys.has(botKey)) {
    return
  }
  const source = snapshot.itemsByBotKey.get(botKey)?.source
  // Check live read freshness synchronously (avoiding 1-frame effect lag) and require all closed pages loaded.
  if (!source || Boolean(source.nextClosedCursor) || !isBotItemsReadCurrent(target.bot, source)) {
    return
  }
  const trackedItems = source.items.filter(
    (item) => item.status === 'needs_you' || item.status === 'done'
  )
  if (trackedItems.length === 0) {
    return
  }
  const storeMarks = useAppStore.getState().botItemActivityMarks
  const effectiveMarks: BotItemActivityMarks =
    nextMark === null
      ? Object.fromEntries(Object.entries(storeMarks).filter(([markKey]) => markKey !== key))
      : { ...storeMarks, [key]: nextMark }
  const botSeenCursor = readBotItemsSeen(target.bot)
  const allRead = trackedItems.every((item) => {
    const mark = readBotItemMark(effectiveMarks, target.bot, item)
    return !isMinimalBotItemUnread(item, {
      seenEventId: source.seenEventId,
      botSeenCursor,
      mark
    })
  })
  if (!allRead) {
    return
  }
  const hostSeenCursor = Math.max(
    botSeenCursor,
    source.seenEventId !== undefined ? (parseBotItemEventId(source.seenEventId) ?? 0) : 0
  )
  const upTo = Math.max(...trackedItems.map(botItemOthersLast))
  if (upTo > hostSeenCursor) {
    void markBotItemsSeen(target.bot, botItemEventId(upTo))
  }
}

function clearHomeWorkspaceUnreadIfSafe(
  bot: Bot,
  liveCache: MinimalSidebarLiveBotCache | undefined,
  homeSessionId: string | null | undefined,
  homePaneKey: string | undefined
): void {
  const botKey = botRefKey(bot)
  const snapshot = liveCache?.getSnapshot()
  const isChatTreeLiveSubscribed =
    !bot.paused &&
    Boolean(snapshot?.liveChatBotKeys.has(botKey)) &&
    Boolean(snapshot?.freshChatBotKeys.has(botKey))
  const cachedChats = snapshot?.chatsByBotKey.get(botKey)
  if (!isChatTreeLiveSubscribed || !cachedChats) {
    return
  }
  const hasOtherUnreadChats = cachedChats.some(
    (candidate) =>
      candidate.chatId !== homeSessionId &&
      candidate.chatId !== bot.chatSessionId &&
      (candidate.unread || Boolean(candidate.unseen))
  )
  if (hasOtherUnreadChats) {
    return
  }
  const selfPaneKeys = new Set<string>(
    [
      homePaneKey,
      homeSessionId ? chatPaneKey(homeSessionId) : undefined,
      bot.chatSessionId ? chatPaneKey(bot.chatSessionId) : undefined
    ].filter((key): key is string => Boolean(key))
  )
  const store = useAppStore.getState()
  const homeWorkspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
  if (!hasOtherUnacknowledgedHomePanes(store, homeWorkspaceId, bot.hostId, selfPaneKeys)) {
    store.setWorkspaceUnreadByUser(homeWorkspaceId, false, bot.hostId)
  }
}

function settleBotChatUnread(
  target: Extract<MinimalSidebarTarget, { kind: 'chat' }>,
  options: MinimalSidebarMarkReadOptions
): void {
  const shouldMark =
    options.status === 'done_unread' ||
    Boolean(target.chat.unseen) ||
    target.chat.unread ||
    Boolean(options.unread)
  if (!shouldMark) {
    return
  }
  const botKey = botRefKey(target.bot)
  const paneKey =
    target.chat.turnDone?.paneKey ??
    (!target.chat.run && target.chat.chatId ? chatPaneKey(target.chat.chatId) : undefined)
  if (paneKey) {
    useAppStore.getState().acknowledgeAgents([paneKey], undefined, 'explicit')
  }
  options.liveCache?.markChatSeenOptimistic(botKey, target.chat.chatId)
  void callBotRpc(target.bot, 'bots.chats.seen', {
    sessionIds: [target.chat.chatId]
  }).catch(() => undefined)
  if (target.chat.origin === 'home' && !target.chat.closed) {
    clearHomeWorkspaceUnreadIfSafe(target.bot, options.liveCache, target.chat.chatId, paneKey)
  }
}

function settleBotHomeUnread(
  target: Extract<MinimalSidebarTarget, { kind: 'bot_home' }>,
  options: MinimalSidebarMarkReadOptions
): void {
  if (options.status !== 'done_unread' && !options.unread) {
    return
  }
  const botKey = botRefKey(target.bot)
  const cachedChats = options.liveCache?.getSnapshot().chatsByBotKey.get(botKey)
  const homeChat = cachedChats?.find((chat) => chat.origin === 'home' && !chat.closed)
  const homeSessionId = homeChat?.chatId ?? target.bot.chatSessionId
  const homePaneKey =
    homeChat?.turnDone?.paneKey ?? (homeSessionId ? chatPaneKey(homeSessionId) : undefined)
  if (homePaneKey) {
    useAppStore.getState().acknowledgeAgents([homePaneKey], undefined, 'explicit')
  }
  if (homeSessionId) {
    options.liveCache?.markChatSeenOptimistic(botKey, homeSessionId)
    void callBotRpc(target.bot, 'bots.chats.seen', {
      sessionIds: [homeSessionId]
    }).catch(() => undefined)
  }
  clearHomeWorkspaceUnreadIfSafe(target.bot, options.liveCache, homeSessionId, homePaneKey)
}

export function clearMinimalSidebarTargetUnread(
  target: MinimalSidebarTarget,
  options?: MinimalSidebarMarkReadOptions
): void {
  if (
    !options ||
    options.status === 'needs_you' ||
    options.status === 'failed' ||
    options.status === 'working'
  ) {
    return
  }
  switch (target.kind) {
    case 'item': {
      if (target.item.status === 'done') {
        markDoneItemRead(target, options.liveCache)
      }
      return
    }
    case 'chat': {
      settleBotChatUnread(target, options)
      return
    }
    case 'bot_home': {
      settleBotHomeUnread(target, options)
      return
    }
    case 'worktree': {
      if (options.status !== 'done_unread' && !options.unread) {
        return
      }
      useAppStore.getState().setWorkspaceUnreadByUser(target.worktreeId, false, target.hostId)
    }
  }
}
