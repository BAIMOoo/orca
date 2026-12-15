import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import {
  botChatTreeWorkerIsWorking,
  type BotChatTreeChat
} from '../../../../shared/bots/bot-chat-tree'
import { maxMinimalStatus, statusPriority } from './minimal-sidebar-model'
import {
  agentCompletionEvidence,
  positiveEventNumber,
  type MinimalSidebarCompletionEvidence
} from './minimal-sidebar-read-ledger'
import type {
  MinimalSidebarAttributedItem,
  MinimalSidebarRowActivitySource,
  MinimalSidebarStatus
} from './minimal-sidebar-types'

export function foldAttributedItemStatus(
  baseStatus: MinimalSidebarStatus,
  items: readonly MinimalSidebarAttributedItem[]
): {
  readonly status: MinimalSidebarStatus
  readonly unread: boolean
  readonly lastActivityAt: number
  readonly question?: string
} {
  let status = baseStatus
  let unread = false
  let lastActivityAt = 0
  let question: string | undefined
  for (const item of items) {
    status = maxMinimalStatus(status, item.status)
    if (item.unread) {
      unread = true
    }
    if (item.lastActivityAt > lastActivityAt) {
      lastActivityAt = item.lastActivityAt
    }
    if (!question && item.status === 'needs_you' && item.question) {
      question = item.question
    }
  }
  return { status, unread, lastActivityAt, ...(question ? { question } : {}) }
}

export function lookupChatRootEntry(
  chat: BotChatTreeChat,
  agentEntryByPaneKey?: ReadonlyMap<string, AgentStatusEntry>
): AgentStatusEntry | undefined {
  if (!agentEntryByPaneKey || agentEntryByPaneKey.size === 0) {
    return undefined
  }
  const sessionId = chat.liveSessionId || chat.chatId
  const key = chat.run?.paneKey || (sessionId ? chatPaneKey(sessionId) : undefined)
  return key ? agentEntryByPaneKey.get(key) : undefined
}

export function botChatCompletionEvidence(
  chat: BotChatTreeChat,
  rootEntry?: AgentStatusEntry
): MinimalSidebarCompletionEvidence | undefined {
  const expectedPane = chat.liveSessionId ? chatPaneKey(chat.liveSessionId) : undefined
  if (
    (expectedPane && chat.turnDone && chat.turnDone.paneKey !== expectedPane) ||
    (chat.turnVerdict !== undefined && chat.turnVerdict !== 'success')
  ) {
    return undefined
  }
  const at = (chat.turnVerdict === 'success' ? chat.turnVerdictAt : undefined) ?? chat.turnDone?.at
  const unread = chat.unread || Boolean(chat.unseen && chat.turnDone)
  return positiveEventNumber(at)
    ? { source: 'turn', at, unread }
    : agentCompletionEvidence(rootEntry, unread)
}

export function homeActivitySource(
  status: MinimalSidebarStatus,
  ownStatus: MinimalSidebarStatus,
  itemStatus: MinimalSidebarStatus,
  pairedAsk: boolean | undefined,
  chat?: BotChatTreeChat
): MinimalSidebarRowActivitySource | undefined {
  if (pairedAsk && status === 'needs_you') {
    return { kind: 'paired_ask' }
  }
  if (
    status === 'idle' ||
    status === 'done_unread' ||
    statusPriority(ownStatus) >= statusPriority(status)
  ) {
    return undefined
  }
  const workers =
    chat?.running.filter((worker) =>
      status === 'needs_you'
        ? worker.state === 'needs-you'
        : status === 'failed'
          ? worker.state === 'failed'
          : botChatTreeWorkerIsWorking(worker) ||
            (worker.state === 'running' && worker.waitsOnBackground && !worker.idle)
    ) ?? []
  if (workers.some((worker) => worker.note === 'from-closed-chat')) {
    return { kind: 'closed_topic_handover' }
  }
  if (workers.some((worker) => worker.note === 'handed-over')) {
    return { kind: 'handed_over_agent' }
  }
  if (workers.length > 0) {
    return { kind: 'home_workers', count: workers.length, workerStatus: status }
  }
  return status === itemStatus ? { kind: 'items_active' } : undefined
}

export function botChatWorkerFailureAt(chat: BotChatTreeChat): number {
  return Math.max(
    0,
    ...chat.running
      .filter((worker) => worker.state === 'failed')
      .map((worker) =>
        worker.settledUndated ? worker.startedAt : (worker.settledAt ?? worker.startedAt)
      )
  )
}
