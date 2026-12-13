import { chatPaneKey } from '../agent-session/view/structured-agent-session-projection'
import { LOCAL_EXECUTION_HOST_ID } from '../execution-host/execution-host'
import {
  botChatTurnVerdictSuppressesUnread,
  type BotChatTreeChat,
  type BotChatTurnVerdict
} from './bot-chat-tree'

const MAX_FAULT_RECEIPTS = 2_048

const faultReceiptByEvidenceKey = new Map<string, number>()
const latestFaultReceiptByPaneKey = new Map<string, number>()

export type BotChatClientUnreadOptions = {
  hostId?: string
  sharedViewer?: boolean
  now?: number
}

function isBotChatFaultVerdict(
  verdict: BotChatTurnVerdict | undefined
): verdict is 'failure' | 'interruption' {
  return verdict === 'failure' || verdict === 'interruption'
}

function setBoundedTimestamp(map: Map<string, number>, key: string, value: number): void {
  map.delete(key)
  map.set(key, value)
  if (map.size > MAX_FAULT_RECEIPTS) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) {
      map.delete(oldest)
    }
  }
}

function firstLocalFaultReceipt(
  hostId: string,
  chatId: string,
  paneKey: string,
  verdict: 'failure' | 'interruption',
  verdictAt: number,
  now: number
): number {
  const key = `${hostId}\u0000${chatId}\u0000${paneKey}\u0000${verdict}\u0000${verdictAt}`
  const existing = faultReceiptByEvidenceKey.get(key)
  const receivedAt = existing ?? now
  setBoundedTimestamp(faultReceiptByEvidenceKey, key, receivedAt)
  const prevLatest = latestFaultReceiptByPaneKey.get(paneKey) ?? 0
  setBoundedTimestamp(latestFaultReceiptByPaneKey, paneKey, Math.max(prevLatest, receivedAt))
  return receivedAt
}

/** Latest local receipt stamped for a paired/shared bot chat fault on this pane, so ack advances past prior-turn stamps. */
export function latestBotChatFaultReceiptAt(paneKey: string): number {
  return latestFaultReceiptByPaneKey.get(paneKey) ?? 0
}

export function chatFailureAckPaneKey(
  chat: Pick<
    BotChatTreeChat,
    | 'chatId'
    | 'liveSessionId'
    | 'run'
    | 'unread'
    | 'closed'
    | 'tab'
    | 'turnVerdict'
    | 'turnVerdictAt'
  >,
  sharedViewer?: boolean
): string | null {
  // Team Share viewer rows arrive from botChatTreeForViewer with owner `unread` cleared and `tab` stripped.
  const viewerMode = sharedViewer ?? chat.tab === undefined
  if (
    (!chat.unread && (!viewerMode || chat.closed)) ||
    chat.run ||
    !isBotChatFaultVerdict(chat.turnVerdict) ||
    chat.turnVerdictAt === undefined
  ) {
    return null
  }
  return chatPaneKey(chat.liveSessionId ?? chat.chatId)
}

/** Client-local unread state: genuine completion reads `turnDone` against local acks, real faults calibrate remote receipts to the local clock and keep unread for shared viewers until locally acked, and cancelled/superseded/unconfirmed/boundary suppress unread. */
export function resolveBotChatClientUnread(
  chat: Pick<
    BotChatTreeChat,
    | 'chatId'
    | 'liveSessionId'
    | 'run'
    | 'unread'
    | 'closed'
    | 'tab'
    | 'turnDone'
    | 'turnVerdict'
    | 'turnVerdictAt'
  >,
  ackOf: ReadonlyMap<string, number>,
  options?: BotChatClientUnreadOptions
): boolean {
  if (botChatTurnVerdictSuppressesUnread(chat.turnVerdict)) {
    return false
  }
  if (chat.turnDone && (chat.turnVerdict === undefined || chat.turnVerdict === 'success')) {
    return (ackOf.get(chat.turnDone.paneKey) ?? 0) < chat.turnDone.at
  }
  const failurePaneKey = chatFailureAckPaneKey(chat, options?.sharedViewer)
  if (
    failurePaneKey !== null &&
    isBotChatFaultVerdict(chat.turnVerdict) &&
    chat.turnVerdictAt !== undefined
  ) {
    const hostId = options?.hostId ?? LOCAL_EXECUTION_HOST_ID
    const effectiveAt =
      hostId !== LOCAL_EXECUTION_HOST_ID
        ? firstLocalFaultReceipt(
            hostId,
            chat.chatId,
            failurePaneKey,
            chat.turnVerdict,
            chat.turnVerdictAt,
            options?.now ?? Date.now()
          )
        : chat.turnVerdictAt
    return (ackOf.get(failurePaneKey) ?? 0) < effectiveAt
  }
  return chat.unread
}
