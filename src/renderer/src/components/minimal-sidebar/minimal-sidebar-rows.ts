import {
  readBotItemMark,
  type BotItemActivityMarks
} from '@/components/activity/inbox/activity-inbox-bot-item-marks'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { WorktreeStatus } from '../../../../shared/worktree/row-display/worktree-status-rollup'
import type { Worktree } from '../../../../shared/worktree/types'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import {
  folderWorkspaceKey,
  workspaceKeyOfRow
} from '../../../../shared/workspace/identity/workspace-scope'
import { isActiveSidebarWorkspace } from '../../../../shared/sidebar-list/selection/active-workspace'
import {
  classifyWorkspaceRow,
  isBotHomeSelected,
  isChatSelected,
  isMinimalBotItemUnread,
  summarizeBotItem
} from './minimal-sidebar-row-classification'
import {
  mapBotChatToMinimalStatus,
  mapBotItemToMinimalStatus,
  mapWorktreeStatusToMinimal,
  maxMinimalStatus
} from './minimal-sidebar-model'
import {
  lookupWorktreeRepo,
  resolveDeviceLabel,
  resolveWorktreeHostId,
  type MinimalSidebarRepoIndex
} from './minimal-sidebar-devices'
import {
  stripLiveBotChatState,
  type MinimalSidebarBotItemsEntry
} from './MinimalSidebarBotSubscriptions'
import type {
  MinimalSidebarAgentPaneRef,
  MinimalSidebarBotSummary,
  MinimalSidebarRow,
  MinimalSidebarStatus
} from './minimal-sidebar-types'

export { classifyWorkspaceRow } from './minimal-sidebar-row-classification'

export type MinimalSidebarActiveSelection = {
  readonly activeWorktreeId: string | null
  readonly activeWorkspaceExecutionHostId: ExecutionHostId | null
  readonly activeSessionId: string | null
  readonly activeSessionWorkspaceId: string | null
  readonly activeSessionHostId: ExecutionHostId | null
}

export type MinimalSidebarRowLabels = {
  readonly localDevice: string
  readonly homeChat: string
  readonly untitledChat: string
  readonly botHomeSummary: string
}

export function assembleMinimalSidebarRows(input: {
  readonly bots: readonly MinimalSidebarBotSummary[]
  readonly homeByBotKey: ReadonlyMap<string, FolderWorkspace>
  readonly itemsByBotKey: ReadonlyMap<string, MinimalSidebarBotItemsEntry>
  readonly liveItemBotKeys: ReadonlySet<string>
  readonly botSeenCursorByBotKey: ReadonlyMap<string, number>
  readonly botItemActivityMarks: BotItemActivityMarks
  readonly chatsByBotKey: ReadonlyMap<string, readonly BotChatTreeChat[]>
  readonly liveChatBotKeys: ReadonlySet<string>
  readonly worktrees: readonly Worktree[]
  readonly botByWorktreeIdentity: ReadonlyMap<string, MinimalSidebarBotSummary>
  readonly childWorktreeIdentities: ReadonlySet<string>
  readonly statusByWorktreeIdentity: ReadonlyMap<string, WorktreeStatus>
  readonly pendingAgentPaneByWorktreeIdentity: ReadonlyMap<string, MinimalSidebarAgentPaneRef>
  readonly activityAtByWorktreeIdentity: ReadonlyMap<string, number>
  readonly repoIndex: MinimalSidebarRepoIndex
  readonly hostLabels: ReadonlyMap<ExecutionHostId, string>
  readonly active: MinimalSidebarActiveSelection
  readonly labels: MinimalSidebarRowLabels
  readonly now: number
}): readonly MinimalSidebarRow[] {
  const rows: MinimalSidebarRow[] = []

  for (const botSummary of input.bots) {
    const { bot, botKey, hostId, hostLabel } = botSummary
    const home = input.homeByBotKey.get(botKey)
    const homePath = home?.folderPath ?? ''
    const homeActivityAt = home
      ? (input.activityAtByWorktreeIdentity.get(
          composeWorktreeHostIdentity(hostId, folderWorkspaceKey(home.id))
        ) ?? home.lastActivityAt)
      : (bot.createdAt ?? 0)

    const isItemsLiveSubscribed = input.liveItemBotKeys.has(botKey)
    let hasLoadedNeedsYou = false
    const itemEntry = input.itemsByBotKey.get(botKey)
    const botSeenCursor = input.botSeenCursorByBotKey.get(botKey)
    for (const item of itemEntry?.items ?? []) {
      if (item.status === 'canceled') {
        continue
      }
      if (item.snoozedUntil !== null && item.snoozedUntil > input.now) {
        continue
      }
      const mark = readBotItemMark(input.botItemActivityMarks, bot, item)
      const itemUnread = isMinimalBotItemUnread(item, {
        seenEventId: itemEntry?.seenEventId,
        botSeenCursor,
        mark
      })
      let status = mapBotItemToMinimalStatus(item, itemUnread)
      if (!isItemsLiveSubscribed && (status === 'needs_you' || status === 'working')) {
        status = 'idle'
      }
      if (item.status === 'done' && status === 'idle') {
        continue
      }
      if (status === 'needs_you') {
        hasLoadedNeedsYou = true
      }
      const { summary, question } = summarizeBotItem(item)
      const contextLabel = item.chat.title?.trim() || undefined
      rows.push({
        id: `item:${botKey}:${item.uid}`,
        kind: 'item',
        isTemporaryWorktree: false,
        itemNumber: item.number,
        itemStatus: item.status,
        ...(contextLabel ? { contextLabel } : {}),
        botKey,
        botName: bot.name,
        hostId,
        hostLabel,
        title: item.title || `#${item.number}`,
        summary,
        ...(question ? { question } : {}),
        status,
        unread: status === 'needs_you' || status === 'done_unread',
        lastActivityAt: item.lastActivityAt || item.updatedAt || item.createdAt,
        repoName: '',
        branch: '',
        path: homePath,
        selected: false,
        target: { kind: 'item', bot, uid: item.uid }
      })
    }

    const liveHomeStatus: MinimalSidebarStatus =
      botSummary.listedNeedsOwner > 0 && !hasLoadedNeedsYou
        ? maxMinimalStatus(botSummary.homeStatus, 'needs_you')
        : botSummary.homeStatus
    const liveHomeUnread =
      botSummary.fallbackUnread || liveHomeStatus === 'needs_you' || liveHomeStatus === 'failed'
    const isChatTreeLiveSubscribed = input.liveChatBotKeys.has(botKey)
    const loadedChats = input.chatsByBotKey.get(botKey)
    const buildBotHomeRow = (): MinimalSidebarRow => ({
      id: `bot-home:${botKey}`,
      kind: 'bot_home',
      isTemporaryWorktree: false,
      origin: 'home',
      botKey,
      botName: bot.name,
      hostId,
      hostLabel,
      title: `${bot.name} · ${input.labels.homeChat}`,
      summary: home?.comment.trim() || input.labels.botHomeSummary,
      status: liveHomeStatus,
      unread: liveHomeUnread,
      lastActivityAt: homeActivityAt,
      repoName: '',
      branch: '',
      path: homePath,
      selected: isBotHomeSelected(bot, input.active),
      target: { kind: 'bot_home', bot }
    })

    if (loadedChats && loadedChats.length > 0) {
      const foldedHomeChat = isChatTreeLiveSubscribed
        ? undefined
        : loadedChats.find((chat) => chat.origin === 'home' && !chat.closed)
      for (const rawChat of loadedChats) {
        const chat = isChatTreeLiveSubscribed ? rawChat : stripLiveBotChatState(rawChat)
        const isFoldedHomeChat = !isChatTreeLiveSubscribed && rawChat === foldedHomeChat
        const title =
          chat.title.trim() ||
          (chat.origin === 'home'
            ? `${bot.name} · ${input.labels.homeChat}`
            : input.labels.untitledChat)
        const contextLabel = chat.originLabel?.trim() || undefined
        const status: MinimalSidebarStatus = isChatTreeLiveSubscribed
          ? mapBotChatToMinimalStatus(chat)
          : isFoldedHomeChat
            ? liveHomeStatus
            : 'idle'
        const unread = isChatTreeLiveSubscribed
          ? chat.unread || Boolean(chat.unseen)
          : isFoldedHomeChat
            ? liveHomeUnread
            : false
        rows.push({
          id: `chat:${botKey}:${chat.chatId}`,
          kind: 'chat',
          isTemporaryWorktree: false,
          origin: chat.origin,
          ...(contextLabel ? { contextLabel } : {}),
          botKey,
          botName: bot.name,
          hostId,
          hostLabel,
          title,
          summary: chat.preview?.trim() || chat.originLabel || '',
          status,
          unread,
          lastActivityAt: isFoldedHomeChat
            ? Math.max(chat.lastActiveAt || 0, homeActivityAt)
            : chat.lastActiveAt || homeActivityAt,
          repoName: '',
          branch: '',
          path: homePath,
          selected: isChatSelected(bot, chat, input.active),
          target: { kind: 'chat', bot, chat }
        })
      }
      if (!isChatTreeLiveSubscribed && !foldedHomeChat) {
        rows.push(buildBotHomeRow())
      }
    } else {
      rows.push(buildBotHomeRow())
    }
  }

  for (const worktree of input.worktrees) {
    if (worktree.isArchived) {
      continue
    }
    const hostId = resolveWorktreeHostId(worktree, input.repoIndex)
    const identity = composeWorktreeHostIdentity(hostId, worktree.id)
    const owningBot = input.botByWorktreeIdentity.get(identity) ?? null
    const { isTemporaryWorktree, workspaceKind } = classifyWorkspaceRow(worktree, {
      hasBotOwner: owningBot !== null,
      hasParent: input.childWorktreeIdentities.has(identity)
    })
    const status = mapWorktreeStatusToMinimal(
      input.statusByWorktreeIdentity.get(identity) ?? 'inactive',
      worktree.isUnread
    )
    const repo = lookupWorktreeRepo(worktree, hostId, input.repoIndex)
    const agentPane = input.pendingAgentPaneByWorktreeIdentity.get(identity)
    const activeWorkspace = {
      worktreeId: input.active.activeWorktreeId,
      hostId: input.active.activeWorkspaceExecutionHostId
    }
    const selected =
      isActiveSidebarWorkspace(
        {
          id: worktree.id,
          hostId,
          runtimeOwnerEnvironmentId: worktree.runtimeOwnerEnvironmentId
        },
        activeWorkspace
      ) ||
      isActiveSidebarWorkspace(
        {
          id: workspaceKeyOfRow(worktree.id),
          hostId,
          runtimeOwnerEnvironmentId: worktree.runtimeOwnerEnvironmentId
        },
        activeWorkspace
      )
    rows.push({
      id: `wt:${identity}`,
      kind: 'worktree',
      workspaceKind,
      isTemporaryWorktree,
      botKey: owningBot?.botKey ?? null,
      botName: owningBot?.name ?? null,
      hostId,
      hostLabel: resolveDeviceLabel(hostId, input.hostLabels, input.labels.localDevice),
      title: worktree.displayName.trim() || worktree.branch.trim() || worktree.id,
      summary: worktree.comment.trim() || worktree.path,
      status,
      unread: worktree.isUnread || status === 'done_unread',
      lastActivityAt: input.activityAtByWorktreeIdentity.get(identity) ?? worktree.lastActivityAt,
      repoName: repo?.displayName ?? '',
      branch: worktree.branch.replace(/^refs\/heads\//, ''),
      path: worktree.path,
      selected,
      target: {
        kind: 'worktree',
        worktreeId: worktree.id,
        hostId,
        ...(agentPane ? { agentPane } : {})
      }
    })
  }

  return rows
}
