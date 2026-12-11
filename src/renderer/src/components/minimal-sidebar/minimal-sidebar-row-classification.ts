import {
  isBotItemCleared,
  isBotItemUnread
} from '@/components/activity/inbox/activity-inbox-bot-item-marks'
import type { DashboardAgentRow } from '@/components/dashboard/rows/dashboard-agent-row'
import { agentVerdictDisplayMark } from '../../../../shared/agent-status/lifecycle/agent-main-agent-verdict'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItemActivityMark } from '../../../../shared/bots/bot-item-activity-marks'
import { isBotItemUnseen } from '../../../../shared/bots/bot-item-groups'
import { parseBotItemEventId, type BotItem } from '../../../../shared/bots/bot-items'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { isActiveSidebarWorkspace } from '../../../../shared/sidebar-list/selection/active-workspace'
import {
  folderWorkspaceKey,
  parseWorkspaceKey,
  workspaceKeyOfRow
} from '../../../../shared/workspace/identity/workspace-scope'
import type { Worktree } from '../../../../shared/worktree/types'
import type { MinimalSidebarActiveSelection } from './minimal-sidebar-rows'
import type {
  MinimalSidebarAgentPaneRef,
  MinimalSidebarRow,
  MinimalSidebarWorkspaceKind
} from './minimal-sidebar-types'

/** Canonical settlement key that stays identical across folded Bot Home and loaded live Home chat. */
export function minimalSidebarRowSettlementKey(
  row: Pick<MinimalSidebarRow, 'id' | 'settlementKey' | 'kind' | 'botKey' | 'origin' | 'target'>
): string {
  if (row.settlementKey) {
    return row.settlementKey
  }
  if (row.botKey) {
    if (row.kind === 'bot_home') {
      return `bot-home:${row.botKey}`
    }
    if (
      row.kind === 'chat' &&
      row.origin === 'home' &&
      row.target.kind === 'chat' &&
      !row.target.chat.closed
    ) {
      return `bot-home:${row.botKey}`
    }
  }
  return row.id
}

export function isMinimalBotItemUnread(
  item: BotItem,
  options: {
    readonly seenEventId?: string
    readonly botSeenCursor?: number
    readonly mark?: BotItemActivityMark
  }
): boolean {
  if (isBotItemCleared(options.mark, item)) {
    return false
  }
  const seenFromRead =
    options.seenEventId !== undefined ? (parseBotItemEventId(options.seenEventId) ?? 0) : 0
  const seenCursor = Math.max(seenFromRead, options.botSeenCursor ?? 0)
  if (options.mark !== undefined) {
    return isBotItemUnread(item, seenCursor, options.mark)
  }
  if (options.seenEventId !== undefined && seenCursor === seenFromRead) {
    return isBotItemUnseen(item, options.seenEventId)
  }
  return isBotItemUnread(item, seenCursor, undefined)
}

function pendingAgentRowPriority(row: DashboardAgentRow): number {
  if (row.state === 'blocked' || row.state === 'waiting') {
    return 4
  }
  const verdict = agentVerdictDisplayMark(row.entry)
  if (verdict === 'failed') {
    return 3
  }
  if (verdict === 'unconfirmed') {
    return 2
  }
  return verdict === 'interrupted' ? 1 : 0
}

export function pickPendingAgentPane(
  rows: readonly DashboardAgentRow[]
): MinimalSidebarAgentPaneRef | undefined {
  let bestRow: DashboardAgentRow | null = null
  let bestPriority = 0
  for (const row of rows) {
    const priority = pendingAgentRowPriority(row)
    if (priority > bestPriority) {
      bestPriority = priority
      bestRow = row
    }
  }
  if (!bestRow) {
    return undefined
  }
  return {
    tabId: bestRow.tab.id,
    paneKey: bestRow.activationPaneKey ?? bestRow.paneKey
  }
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

export function summarizeBotItem(item: BotItem): { summary: string; question?: string } {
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

export function isBotHomeSelected(bot: Bot, active: MinimalSidebarActiveSelection): boolean {
  const homeId = folderWorkspaceKey(bot.folderWorkspaceId)
  return (
    active.activeWorktreeId === homeId &&
    (active.activeWorkspaceExecutionHostId === null ||
      active.activeWorkspaceExecutionHostId === bot.hostId)
  )
}

export function isChatSelected(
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

export function isWorktreeSelected(
  worktree: Pick<Worktree, 'id' | 'runtimeOwnerEnvironmentId'>,
  hostId: ExecutionHostId,
  active: MinimalSidebarActiveSelection
): boolean {
  const activeWorkspace = {
    worktreeId: active.activeWorktreeId,
    hostId: active.activeWorkspaceExecutionHostId
  }
  return (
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
  )
}
