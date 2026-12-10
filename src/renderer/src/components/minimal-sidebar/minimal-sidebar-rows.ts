import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { WorktreeStatus } from '../../../../shared/worktree/row-display/worktree-status-rollup'
import type { Worktree } from '../../../../shared/worktree/types'
import { getWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import {
  folderWorkspaceKey,
  parseWorkspaceKey,
  workspaceKeyOfRow
} from '../../../../shared/workspace/identity/workspace-scope'
import { isActiveSidebarWorkspace } from '../../../../shared/sidebar-list/selection/active-workspace'
import {
  mapBotChatToMinimalStatus,
  mapBotItemToMinimalStatus,
  mapWorktreeStatusToMinimal,
  maxMinimalStatus
} from './minimal-sidebar-model'
import { resolveDeviceLabel } from './minimal-sidebar-devices'
import type {
  MinimalSidebarBotSummary,
  MinimalSidebarRow,
  MinimalSidebarStatus,
  MinimalSidebarWorkspaceKind
} from './minimal-sidebar-types'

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

export function classifyWorkspaceRow(
  worktree: Pick<Worktree, 'id' | 'isMainWorktree' | 'isPinned' | 'botOwner'>,
  options: { readonly hasBotOwner: boolean; readonly hasParent: boolean }
): { readonly isTemporaryWorktree: boolean; readonly workspaceKind: MinimalSidebarWorkspaceKind } {
  const isFolder = parseWorkspaceKey(worktree.id)?.type === 'folder'
  const botDerived =
    options.hasBotOwner || Boolean(worktree.botOwner && !worktree.botOwner.released)
  const isRegularFolder = isFolder && !botDerived && !options.hasParent
  const isPrimaryCheckout =
    !isFolder && worktree.isMainWorktree && !botDerived && !options.hasParent

  if (isPrimaryCheckout) {
    return { isTemporaryWorktree: false, workspaceKind: 'main' }
  }
  if (isRegularFolder) {
    return { isTemporaryWorktree: false, workspaceKind: 'folder' }
  }
  if (worktree.isPinned) {
    return {
      isTemporaryWorktree: false,
      workspaceKind: isFolder ? 'folder' : worktree.isMainWorktree ? 'main' : 'workspace'
    }
  }
  return { isTemporaryWorktree: true, workspaceKind: 'temp' }
}

function summarizeBotItem(item: BotItem): { summary: string; question?: string } {
  const questionGist = item.question?.gist?.trim() || item.question?.text?.trim()
  if (questionGist) {
    return { summary: questionGist, question: questionGist }
  }
  const waitText = item.wait?.text?.trim()
  if (waitText) {
    return { summary: waitText }
  }
  return { summary: item.description?.trim() || item.chat.title || '' }
}

function isBotHomeSelected(bot: Bot, active: MinimalSidebarActiveSelection): boolean {
  const homeId = folderWorkspaceKey(bot.folderWorkspaceId)
  return (
    active.activeWorktreeId === homeId &&
    (active.activeWorkspaceExecutionHostId === null ||
      active.activeWorkspaceExecutionHostId === bot.hostId)
  )
}

function isChatSelected(
  bot: Bot,
  chat: BotChatTreeChat,
  active: MinimalSidebarActiveSelection
): boolean {
  const homeId = folderWorkspaceKey(bot.folderWorkspaceId)
  if (
    active.activeSessionId &&
    active.activeSessionWorkspaceId === homeId &&
    active.activeSessionHostId === bot.hostId
  ) {
    return active.activeSessionId === chat.chatId || active.activeSessionId === chat.liveSessionId
  }
  return chat.origin === 'home' && !chat.closed && isBotHomeSelected(bot, active)
}

export function assembleMinimalSidebarRows(input: {
  readonly bots: readonly MinimalSidebarBotSummary[]
  readonly homeByBotKey: ReadonlyMap<string, FolderWorkspace>
  readonly itemsByBotKey: ReadonlyMap<string, readonly BotItem[]>
  readonly chatsByBotKey: ReadonlyMap<string, readonly BotChatTreeChat[]>
  readonly worktrees: readonly Worktree[]
  readonly botByWorktreeIdentity: ReadonlyMap<string, MinimalSidebarBotSummary>
  readonly childWorktreeIdentities: ReadonlySet<string>
  readonly statusByWorktreeIdentity: ReadonlyMap<string, WorktreeStatus>
  readonly activityAtByWorktreeIdentity: ReadonlyMap<string, number>
  readonly reposById: ReadonlyMap<string, Repo>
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
          getWorktreeHostIdentity({ id: folderWorkspaceKey(home.id), hostId })
        ) ?? home.lastActivityAt)
      : (bot.createdAt ?? 0)

    let hasLoadedNeedsYou = false
    for (const item of input.itemsByBotKey.get(botKey) ?? []) {
      if (item.status === 'canceled') {
        continue
      }
      if (item.snoozedUntil !== null && item.snoozedUntil > input.now) {
        continue
      }
      const status = mapBotItemToMinimalStatus(item)
      if (item.status === 'done' && status === 'idle') {
        continue
      }
      if (status === 'needs_you') {
        hasLoadedNeedsYou = true
      }
      const { summary, question } = summarizeBotItem(item)
      rows.push({
        id: `item:${botKey}:${item.uid}`,
        kind: 'item',
        isTemporaryWorktree: false,
        itemNumber: item.number,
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
        repoName: bot.name,
        branch: item.chat.title ?? '',
        path: homePath,
        selected: false,
        target: { kind: 'item', bot, uid: item.uid }
      })
    }

    const loadedChats = input.chatsByBotKey.get(botKey)
    if (loadedChats && loadedChats.length > 0) {
      for (const chat of loadedChats) {
        const title =
          chat.title.trim() ||
          (chat.origin === 'home'
            ? `${bot.name} · ${input.labels.homeChat}`
            : input.labels.untitledChat)
        rows.push({
          id: `chat:${botKey}:${chat.chatId}`,
          kind: 'chat',
          isTemporaryWorktree: false,
          origin: chat.origin,
          botKey,
          botName: bot.name,
          hostId,
          hostLabel,
          title,
          summary: chat.preview?.trim() || chat.originLabel || '',
          status: mapBotChatToMinimalStatus(chat),
          unread: chat.unread || Boolean(chat.unseen),
          lastActivityAt: chat.lastActiveAt || homeActivityAt,
          repoName: bot.name,
          branch: chat.originLabel ?? '',
          path: homePath,
          selected: isChatSelected(bot, chat, input.active),
          target: { kind: 'chat', bot, chat }
        })
      }
    } else {
      const status: MinimalSidebarStatus =
        botSummary.listedNeedsOwner > 0 && !hasLoadedNeedsYou
          ? maxMinimalStatus(botSummary.fallbackStatus, 'needs_you')
          : botSummary.fallbackStatus
      rows.push({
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
        status,
        unread: botSummary.fallbackUnread || status === 'needs_you' || status === 'failed',
        lastActivityAt: homeActivityAt,
        repoName: bot.name,
        branch: '',
        path: homePath,
        selected: isBotHomeSelected(bot, input.active),
        target: { kind: 'bot_home', bot }
      })
    }
  }

  for (const worktree of input.worktrees) {
    if (worktree.isArchived) {
      continue
    }
    const hostId = worktree.hostId ?? LOCAL_EXECUTION_HOST_ID
    const identity = getWorktreeHostIdentity({ id: worktree.id, hostId })
    const owningBot = input.botByWorktreeIdentity.get(identity) ?? null
    const { isTemporaryWorktree, workspaceKind } = classifyWorkspaceRow(worktree, {
      hasBotOwner: owningBot !== null,
      hasParent: input.childWorktreeIdentities.has(identity)
    })
    const status = mapWorktreeStatusToMinimal(
      input.statusByWorktreeIdentity.get(identity) ?? 'inactive',
      worktree.isUnread
    )
    const repo = input.reposById.get(worktree.repoId)
    const selected =
      isActiveSidebarWorkspace(worktree, {
        worktreeId: input.active.activeWorktreeId,
        hostId: input.active.activeWorkspaceExecutionHostId
      }) ||
      (input.active.activeWorktreeId === workspaceKeyOfRow(worktree.id) &&
        (input.active.activeWorkspaceExecutionHostId === null ||
          input.active.activeWorkspaceExecutionHostId === hostId))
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
      repoName: repo?.displayName ?? owningBot?.name ?? '',
      branch: worktree.branch.replace(/^refs\/heads\//, ''),
      path: worktree.path,
      selected,
      target: { kind: 'worktree', worktreeId: worktree.id, hostId }
    })
  }

  return rows
}
