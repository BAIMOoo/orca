import { parseExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { BotChatOrigin } from '../../../../shared/bots/bot-chat-tree'
import type {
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
    if (!isRecord(raw)) {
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
    if (!isRecord(raw)) {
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
        settledAt: raw.settledAt
      }
    ])
  }
  return capSettledBotChatsMap(entries)
}
