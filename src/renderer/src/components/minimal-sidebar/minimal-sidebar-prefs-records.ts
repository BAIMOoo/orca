import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { BotChatOrigin, BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import { parseMinimalSidebarReadVersions, positiveEventNumber } from './minimal-sidebar-read-ledger'
import type {
  MinimalSidebarArchiveBaseline,
  MinimalSidebarClosedSession,
  MinimalSidebarSettledBotChatMeta
} from './minimal-sidebar-types'

export const MAX_MINIMAL_SIDEBAR_CLOSED_SESSIONS = 100
export const MAX_MINIMAL_SIDEBAR_SETTLED_BOT_CHATS = 200

function parseBotChatOrigin(value: unknown): BotChatOrigin | undefined {
  switch (value) {
    case 'home':
    case 'slack':
    case 'linear':
    case 'github':
    case 'automation':
    case 'side':
      return value
    default:
      return undefined
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseArchiveBaseline(value: unknown): MinimalSidebarArchiveBaseline | undefined {
  if (!isRecord(value)) {
    return undefined
  }
  const versions = parseMinimalSidebarReadVersions(value.versions)
  return {
    ...(positiveEventNumber(value.activityEventAt)
      ? { activityEventAt: value.activityEventAt }
      : {}),
    ...(versions ? { versions } : {})
  }
}

export function parseArchiveBaselines(
  value: unknown,
  settledRows: Readonly<Record<string, number>>
): Readonly<Record<string, MinimalSidebarArchiveBaseline>> {
  if (!isRecord(value)) {
    return {}
  }
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, raw]) => {
      const baseline = parseArchiveBaseline(raw)
      return Object.hasOwn(settledRows, key) && baseline ? [[key, baseline]] : []
    })
  )
}

export function capClosedSessionsMap(
  entries: readonly (readonly [string, MinimalSidebarClosedSession])[]
): Record<string, MinimalSidebarClosedSession> {
  if (entries.length <= MAX_MINIMAL_SIDEBAR_CLOSED_SESSIONS) {
    return Object.fromEntries(entries)
  }
  const sorted = [...entries].sort(
    (left, right) => right[1].closedAt - left[1].closedAt || left[0].localeCompare(right[0])
  )
  return Object.fromEntries(sorted.slice(0, MAX_MINIMAL_SIDEBAR_CLOSED_SESSIONS))
}

export function capSettledBotChatsMap(
  entries: readonly (readonly [string, MinimalSidebarSettledBotChatMeta])[]
): Record<string, MinimalSidebarSettledBotChatMeta> {
  if (entries.length <= MAX_MINIMAL_SIDEBAR_SETTLED_BOT_CHATS) {
    return Object.fromEntries(entries)
  }
  const sorted = [...entries].sort(
    (left, right) => right[1].settledAt - left[1].settledAt || left[0].localeCompare(right[0])
  )
  return Object.fromEntries(sorted.slice(0, MAX_MINIMAL_SIDEBAR_SETTLED_BOT_CHATS))
}

export function parseClosedSessionsMap(
  value: unknown
): Readonly<Record<string, MinimalSidebarClosedSession>> {
  if (!isRecord(value)) {
    return {}
  }
  const entries: [string, MinimalSidebarClosedSession][] = []
  for (const [key, raw] of Object.entries(value)) {
    if (key.startsWith('bot-home:') || !isRecord(raw)) {
      continue
    }
    const hostId = typeof raw.hostId === 'string' ? parseExecutionHostId(raw.hostId)?.id : null
    if (
      !hostId ||
      typeof raw.sessionId !== 'string' ||
      !raw.sessionId ||
      typeof raw.workspaceId !== 'string' ||
      !raw.workspaceId ||
      typeof raw.projectKey !== 'string' ||
      typeof raw.projectName !== 'string' ||
      typeof raw.title !== 'string' ||
      typeof raw.path !== 'string' ||
      typeof raw.closedAt !== 'number' ||
      !Number.isFinite(raw.closedAt)
    ) {
      continue
    }
    const physicalHostId =
      typeof raw.physicalHostId === 'string'
        ? parseExecutionHostId(raw.physicalHostId)?.id
        : undefined
    entries.push([
      key,
      {
        sessionId: raw.sessionId,
        ...(typeof raw.providerSessionId === 'string' && raw.providerSessionId
          ? { providerSessionId: raw.providerSessionId }
          : {}),
        workspaceId: raw.workspaceId,
        hostId,
        ...(physicalHostId ? { physicalHostId } : {}),
        projectKey: raw.projectKey,
        projectName: raw.projectName,
        ...(typeof raw.branchBadge === 'string' && raw.branchBadge
          ? { branchBadge: raw.branchBadge }
          : {}),
        title: raw.title,
        ...(typeof raw.agent === 'string' && raw.agent ? { agent: raw.agent } : {}),
        isStructuredChat:
          typeof raw.isStructuredChat === 'boolean' ? raw.isStructuredChat : undefined,
        ...(typeof raw.filePath === 'string' && raw.filePath ? { filePath: raw.filePath } : {}),
        ...(typeof raw.resumeCommand === 'string' && raw.resumeCommand
          ? { resumeCommand: raw.resumeCommand }
          : {}),
        ...(typeof raw.hostPairingRevision === 'number' && Number.isFinite(raw.hostPairingRevision)
          ? { hostPairingRevision: raw.hostPairingRevision }
          : {}),
        path: raw.path,
        ...(typeof raw.lastActivityAt === 'number' && Number.isFinite(raw.lastActivityAt)
          ? { lastActivityAt: raw.lastActivityAt }
          : {}),
        archiveBaseline: parseArchiveBaseline(raw.archiveBaseline),
        closedAt: raw.closedAt
      }
    ])
  }
  return capClosedSessionsMap(entries)
}

export function parseSettledBotChatsMap(
  value: unknown
): Readonly<Record<string, MinimalSidebarSettledBotChatMeta>> {
  if (!isRecord(value)) {
    return {}
  }
  const entries: [string, MinimalSidebarSettledBotChatMeta][] = []
  for (const [key, raw] of Object.entries(value)) {
    if (key.startsWith('bot-home:') || !isRecord(raw)) {
      continue
    }
    const hostId = typeof raw.hostId === 'string' ? parseExecutionHostId(raw.hostId)?.id : null
    if (
      !hostId ||
      typeof raw.chatId !== 'string' ||
      !raw.chatId ||
      typeof raw.botKey !== 'string' ||
      !raw.botKey ||
      typeof raw.botId !== 'string' ||
      !raw.botId ||
      typeof raw.botName !== 'string' ||
      typeof raw.title !== 'string' ||
      typeof raw.settledAt !== 'number' ||
      !Number.isFinite(raw.settledAt)
    ) {
      continue
    }
    const origin = parseBotChatOrigin(raw.origin)
    const settledFailedCount =
      typeof raw.settledFailedCount === 'number' &&
      Number.isInteger(raw.settledFailedCount) &&
      raw.settledFailedCount > 0
        ? raw.settledFailedCount
        : undefined
    const settledFailedWorkerIds = Array.isArray(raw.settledFailedWorkerIds)
      ? [
          ...new Set(
            raw.settledFailedWorkerIds.filter(
              (entry): entry is string => typeof entry === 'string' && entry.length > 0
            )
          )
        ]
      : []
    entries.push([
      key,
      {
        chatId: raw.chatId,
        botKey: raw.botKey,
        botId: raw.botId,
        botName: raw.botName,
        hostId,
        title: raw.title,
        ...(origin ? { origin } : {}),
        ...(typeof raw.originLabel === 'string' && raw.originLabel
          ? { originLabel: raw.originLabel }
          : {}),
        ...(typeof raw.path === 'string' && raw.path ? { path: raw.path } : {}),
        archiveBaseline: parseArchiveBaseline(raw.archiveBaseline),
        settledAt: raw.settledAt,
        ...(settledFailedCount !== undefined ? { settledFailedCount } : {}),
        ...(settledFailedWorkerIds.length > 0 ? { settledFailedWorkerIds } : {})
      }
    ])
  }
  return capSettledBotChatsMap(entries)
}

/** Collects ONLY keys with positive closure evidence so phased startup never wipes unloaded folders/bots (B27). */
export function collectConfirmedClosedOpenSettledKeys(input: {
  readonly openSettledKeys: readonly string[]
  readonly openRowSettlementKeys: ReadonlySet<string>
  readonly prevOpenSessions: ReadonlyMap<string, readonly string[]>
  readonly loadedWorkspaceIdentities: ReadonlySet<string>
  readonly freshChatBotKeys: ReadonlySet<string>
  readonly liveChatsByBotKey: ReadonlyMap<string, readonly BotChatTreeChat[]>
  readonly hydrationSucceeded: boolean
  readonly unifiedTabsByWorktree: Readonly<Record<string, readonly { readonly id: string }[]>>
}): ReadonlySet<string> {
  const confirmed = new Set<string>()
  const openSettledSet = new Set(input.openSettledKeys)
  for (const [key, identities] of input.prevOpenSessions) {
    if (
      openSettledSet.has(key) &&
      !input.openRowSettlementKeys.has(key) &&
      identities.some((id) => input.loadedWorkspaceIdentities.has(id))
    ) {
      confirmed.add(key)
    }
  }
  for (const key of input.openSettledKeys) {
    if (confirmed.has(key)) {
      continue
    }
    if (key.startsWith('chat:')) {
      for (const botKey of input.freshChatBotKeys) {
        const prefix = `chat:${botKey}:`
        if (!key.startsWith(prefix)) {
          continue
        }
        const liveChats = input.liveChatsByBotKey.get(botKey)
        if (liveChats) {
          const chatId = key.slice(prefix.length)
          const chat = liveChats.find((entry) => entry.chatId === chatId)
          if (!chat || (chat.closed && !chat.tab)) {
            confirmed.add(key)
          }
        }
        break
      }
      continue
    }
    if (input.openRowSettlementKeys.has(key)) {
      continue
    }
    if (input.hydrationSucceeded && key.startsWith('tab:')) {
      const [hostIdRaw, worktreeId, tabId] = key.slice(4).split('\u0000')
      const hostId: ExecutionHostId | undefined = hostIdRaw
        ? parseExecutionHostId(hostIdRaw)?.id
        : undefined
      if (
        hostId &&
        worktreeId &&
        tabId &&
        input.loadedWorkspaceIdentities.has(composeWorktreeHostIdentity(hostId, worktreeId)) &&
        !(input.unifiedTabsByWorktree[worktreeId] ?? []).some((tab) => tab.id === tabId)
      ) {
        confirmed.add(key)
      }
    }
  }
  return confirmed
}
