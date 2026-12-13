import { chatPaneKey } from '../agent-session/view/structured-agent-session-projection'
import type { AgentStatusState } from '../agent-status/contracts/agent-status-types'
import { agentMainAgentVerdict } from '../agent-status/lifecycle/agent-main-agent-verdict'
import type { AgentTurnOutcome } from '../agent-status/lifecycle/agent-turn-outcome'
import {
  canonicalExecutionHostId,
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId
} from '../execution-host/execution-host'
import {
  botChatTurnVerdictSuppressesUnread,
  type BotChatTreeChat,
  type BotChatTurnVerdict
} from './bot-chat-tree'

const MAX_FAULT_RECEIPTS = 2_048

export type BotChatLocalAckRecord = {
  /** Mixed-clock stamp written to `acknowledgedAgentsByPaneKey` alongside this local ack. */
  mixedAck: number
  /** Pure local wall-clock time when the client acknowledged this pane. */
  localAck: number
}

export type BotChatLiveFaultSource = {
  state: AgentStatusState
  interrupted?: boolean
  mainAgent?: { state: AgentStatusState; outcome?: AgentTurnOutcome; stateStartedAt: number }
  turnEndedAt?: number
  stateStartedAt?: number
  mirroredEvidenceReceivedAt?: number
  observation?: { origin: string; authorityId: string }
}

type BotChatFaultFields = Pick<
  BotChatTreeChat,
  'chatId' | 'liveSessionId' | 'run' | 'unread' | 'closed' | 'tab' | 'turnVerdict' | 'turnVerdictAt'
>

const faultReceiptByEvidenceKey = new Map<string, number>()
const latestFaultReceiptByPaneKey = new Map<string, number>()
const localAckByPaneKey = new Map<string, BotChatLocalAckRecord>()

export type BotChatClientUnreadOptions = {
  hostId?: string
  sharedViewer?: boolean
  now?: number
  /** Pure local-clock ack records by paneKey so fast-clock mixed acks never swallow newer faults. */
  localAckOf?: ReadonlyMap<string, BotChatLocalAckRecord>
  /** First local observation timestamp from an already-landed matching live status row. */
  liveReceiptAt?: number
}

function isBotChatFaultVerdict(
  verdict: BotChatTurnVerdict | null | undefined
): verdict is 'failure' | 'interruption' {
  return verdict === 'failure' || verdict === 'interruption'
}

function validPositiveTimestamp(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

function normalizeFaultHostKey(hostId: string): string {
  if (hostId.startsWith('environment:')) {
    const environmentId = hostId.slice('environment:'.length)
    return environmentId ? toRuntimeExecutionHostId(environmentId) : hostId
  }
  return canonicalExecutionHostId(hostId) ?? hostId
}

function setBoundedEntry<T>(map: Map<string, T>, key: string, value: T): void {
  map.delete(key)
  map.set(key, value)
  if (map.size > MAX_FAULT_RECEIPTS) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) {
      map.delete(oldest)
    }
  }
}

function recordFaultReceipt(
  hostId: string,
  paneKey: string,
  verdict: 'failure' | 'interruption',
  verdictAt: number,
  candidateAt: number,
  preferEarlier: boolean
): number {
  const key = `${normalizeFaultHostKey(hostId)}\u0000${paneKey}\u0000${verdict}\u0000${verdictAt}`
  const existing = faultReceiptByEvidenceKey.get(key)
  const receivedAt =
    existing === undefined
      ? candidateAt
      : preferEarlier
        ? Math.min(existing, candidateAt)
        : existing
  setBoundedEntry(faultReceiptByEvidenceKey, key, receivedAt)
  const prevLatest = latestFaultReceiptByPaneKey.get(paneKey) ?? 0
  setBoundedEntry(latestFaultReceiptByPaneKey, paneKey, Math.max(prevLatest, receivedAt))
  return receivedAt
}

function extractLiveFaultEvidence(entry: BotChatLiveFaultSource | undefined): {
  hostId: string
  verdict: 'failure' | 'interruption'
  verdictAt: number
  receivedAt: number
} | null {
  if (!entry) {
    return null
  }
  const verdict = agentMainAgentVerdict(entry)
  if (!isBotChatFaultVerdict(verdict)) {
    return null
  }
  const verdictAt =
    entry.mainAgent?.state === 'done' && validPositiveTimestamp(entry.mainAgent.stateStartedAt)
      ? entry.mainAgent.stateStartedAt
      : validPositiveTimestamp(entry.turnEndedAt ?? entry.stateStartedAt)
  const receivedAt = validPositiveTimestamp(entry.mirroredEvidenceReceivedAt)
  const authorityId =
    entry.observation?.origin === 'structured' ? entry.observation.authorityId : undefined
  if (
    verdictAt === undefined ||
    receivedAt === undefined ||
    !authorityId ||
    authorityId === LOCAL_EXECUTION_HOST_ID
  ) {
    return null
  }
  return { hostId: normalizeFaultHostKey(authorityId), verdict, verdictAt, receivedAt }
}

/** First local receipt timestamp from a mirrored live status row matching this chat fault, or 0 if absent. */
export function matchingLiveBotChatFaultReceiptAt(
  entries: ReadonlyMap<string, BotChatLiveFaultSource>,
  chat: BotChatFaultFields,
  hostId: string,
  sharedViewer?: boolean
): number {
  const paneKey = chatFailureAckPaneKey(chat, sharedViewer)
  if (!paneKey || !isBotChatFaultVerdict(chat.turnVerdict) || chat.turnVerdictAt === undefined) {
    return 0
  }
  const live = extractLiveFaultEvidence(entries.get(paneKey))
  return live &&
    live.hostId === normalizeFaultHostKey(hostId) &&
    live.verdict === chat.turnVerdict &&
    live.verdictAt === chat.turnVerdictAt
    ? live.receivedAt
    : 0
}

/** Record pure local-clock ack alongside its mixed ack stamp and seed any matching live fault receipt. */
export function recordBotChatLocalAcknowledgement(
  paneKey: string,
  record: BotChatLocalAckRecord | null,
  liveEntry?: BotChatLiveFaultSource
): void {
  if (record) {
    setBoundedEntry(localAckByPaneKey, paneKey, record)
  }
  const liveFault = extractLiveFaultEvidence(liveEntry)
  if (liveFault) {
    recordFaultReceipt(
      liveFault.hostId,
      paneKey,
      liveFault.verdict,
      liveFault.verdictAt,
      liveFault.receivedAt,
      true
    )
  }
}

export function clearBotChatLocalAcknowledgement(paneKey: string): void {
  localAckByPaneKey.delete(paneKey)
}

export function clearBotChatLocalAcknowledgements(paneKeys: Iterable<string>): void {
  for (const paneKey of paneKeys) {
    localAckByPaneKey.delete(paneKey)
  }
}

/** Drop local ack entries whose paired mixed ack was removed or replaced by an external sync. */
export function pruneStaleBotChatLocalAcknowledgements(
  localAcks: Record<string, BotChatLocalAckRecord> | undefined,
  mixedAcks: Readonly<Record<string, number>>,
  candidateKeys?: Iterable<string>
): Record<string, BotChatLocalAckRecord> | undefined {
  if (!localAcks) {
    return localAcks
  }
  let next: Record<string, BotChatLocalAckRecord> | null = null
  for (const key of candidateKeys ?? Object.keys(localAcks)) {
    const entry = localAcks[key]
    if (entry !== undefined && entry.mixedAck !== mixedAcks[key]) {
      localAckByPaneKey.delete(key)
      next ??= { ...localAcks }
      delete next[key]
    }
  }
  return next ?? localAcks
}

export function moveBotChatLocalAcknowledgement(fromPaneKey: string, toPaneKey: string): void {
  if (fromPaneKey === toPaneKey) {
    return
  }
  const existing = localAckByPaneKey.get(fromPaneKey)
  if (!existing) {
    return
  }
  localAckByPaneKey.delete(fromPaneKey)
  setBoundedEntry(localAckByPaneKey, toPaneKey, existing)
}

/** Latest local receipt stamped for a paired/shared bot chat fault on this pane, so ack advances past prior-turn stamps. */
export function latestBotChatFaultReceiptAt(paneKey: string): number {
  return latestFaultReceiptByPaneKey.get(paneKey) ?? 0
}

function resolveLocalFaultAck(
  paneKey: string,
  mixedAck: number,
  localAckOf?: ReadonlyMap<string, BotChatLocalAckRecord>
): number {
  if (mixedAck <= 0) {
    return 0
  }
  const explicit = localAckOf?.get(paneKey)
  if (explicit && explicit.mixedAck === mixedAck && explicit.localAck > 0) {
    return explicit.localAck
  }
  const recorded = localAckByPaneKey.get(paneKey)
  if (recorded && recorded.mixedAck === mixedAck && recorded.localAck > 0) {
    return recorded.localAck
  }
  return mixedAck
}

/** Pane keys whose read marks determine unread state for this chat list. */
export function botChatUnreadPaneKeys(
  chats: readonly (BotChatFaultFields & Pick<BotChatTreeChat, 'turnDone'>)[],
  sharedViewer?: boolean
): string[] {
  return chats.flatMap((chat) => {
    if (botChatTurnVerdictSuppressesUnread(chat.turnVerdict)) {
      return []
    }
    if (chat.turnDone && (chat.turnVerdict === undefined || chat.turnVerdict === 'success')) {
      return [chat.turnDone.paneKey]
    }
    const failurePaneKey = chatFailureAckPaneKey(chat, sharedViewer)
    return failurePaneKey ? [failurePaneKey] : []
  })
}

export function chatFailureAckPaneKey(
  chat: BotChatFaultFields,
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

/** Client-local unread state: genuine completion reads `turnDone` against local acks, real faults compare local receipt against pure local ack so remote clock skew never swallows or revives them, and cancelled/superseded/unconfirmed/boundary suppress unread. */
export function resolveBotChatClientUnread(
  chat: BotChatFaultFields & Pick<BotChatTreeChat, 'turnDone'>,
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
    const mixedAck = ackOf.get(failurePaneKey) ?? 0
    const hostId = options?.hostId ?? LOCAL_EXECUTION_HOST_ID
    if (hostId === LOCAL_EXECUTION_HOST_ID) {
      return mixedAck < chat.turnVerdictAt
    }
    const liveReceipt = validPositiveTimestamp(options?.liveReceiptAt)
    const localReceiptAt = recordFaultReceipt(
      hostId,
      failurePaneKey,
      chat.turnVerdict,
      chat.turnVerdictAt,
      liveReceipt ?? options?.now ?? Date.now(),
      liveReceipt !== undefined
    )
    const localAck = resolveLocalFaultAck(failurePaneKey, mixedAck, options?.localAckOf)
    return localAck < localReceiptAt
  }
  return chat.unread
}
