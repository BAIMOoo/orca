import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import { resolveDeviceLabel } from './minimal-sidebar-devices'
import type {
  MinimalSidebarBotProjectBinding,
  MinimalSidebarProjectDescriptor
} from './minimal-sidebar-project-catalog'
import type { MinimalSidebarClosedSession, MinimalSidebarRow } from './minimal-sidebar-types'

export function resolveFusedRowProjectKeys(
  rawBotRow: MinimalSidebarRow,
  binding: MinimalSidebarBotProjectBinding | undefined,
  legacyBoundKeys: readonly string[] | undefined,
  catalogByKey: ReadonlyMap<string, MinimalSidebarProjectDescriptor>
): readonly string[] {
  if (!binding) {
    return (legacyBoundKeys ?? []).filter((key) => catalogByKey.has(key))
  }
  if (rawBotRow.target.kind === 'chat') {
    const chatId = rawBotRow.target.chat.chatId
    const liveId = rawBotRow.target.chat.liveSessionId
    const perChat =
      binding.chatProjectKeysByChatId.get(chatId) ??
      (liveId ? binding.chatProjectKeysByChatId.get(liveId) : undefined)
    if (perChat && perChat.length > 0) {
      return perChat.filter((key) => catalogByKey.has(key))
    }
  }
  if (binding.botLevelProjectKeys.length > 0) {
    return binding.botLevelProjectKeys.filter((key) => catalogByKey.has(key))
  }
  // When a Bot only touches multiple projects through per-chat workers, never broadcast unrelated chats across all projects (B8).
  if (binding.chatProjectKeysByChatId.size === 0 && binding.allBoundProjectKeys.length === 1) {
    return binding.allBoundProjectKeys.filter((key) => catalogByKey.has(key))
  }
  return []
}

export function isClosedSessionExcludedOrOpen(
  closed: MinimalSidebarClosedSession,
  openSessionKeys: ReadonlySet<string>,
  allOpenSessionKeys?: ReadonlySet<string>,
  excludedWorktreeIdentities?: ReadonlySet<string>
): boolean {
  const closedPhysicalIdentity = composeWorktreeHostIdentity(
    closed.physicalHostId ?? closed.hostId,
    closed.workspaceId
  )
  const closedScopeIdentity = composeWorktreeHostIdentity(closed.hostId, closed.workspaceId)
  if (
    excludedWorktreeIdentities?.has(closedPhysicalIdentity) ||
    excludedWorktreeIdentities?.has(closedScopeIdentity)
  ) {
    return true
  }
  const primaryOpenKey = `${closed.hostId}\u0000${closed.sessionId}`
  if (openSessionKeys.has(primaryOpenKey) || allOpenSessionKeys?.has(primaryOpenKey)) {
    return true
  }
  if (closed.providerSessionId) {
    const providerOpenKey = `${closed.hostId}\u0000${closed.providerSessionId}`
    return Boolean(openSessionKeys.has(providerOpenKey) || allOpenSessionKeys?.has(providerOpenKey))
  }
  return false
}

export function buildClosedSessionRow(input: {
  readonly closed: MinimalSidebarClosedSession
  readonly hostLabels: ReadonlyMap<ExecutionHostId, string>
  readonly deviceAliases?: Readonly<Record<string, string>>
  readonly localDeviceLabel: string
}): { readonly closedKey: string; readonly row: MinimalSidebarRow } {
  const { closed } = input
  const parsedHost = parseExecutionHostId(closed.hostId)
  const hostLabel = resolveDeviceLabel(
    parsedHost?.id ?? closed.hostId,
    input.hostLabels,
    input.localDeviceLabel,
    input.deviceAliases
  )
  const closedKey = `session:${closed.hostId}\u0000${closed.sessionId}`
  return {
    closedKey,
    row: {
      id: `closed:${closed.hostId}\u0000${closed.sessionId}`,
      settlementKey: closedKey,
      kind: 'closed_session',
      projectKey: closed.projectKey,
      projectName: closed.projectName,
      ...(closed.branchBadge ? { branchBadge: closed.branchBadge } : {}),
      sessionId: closed.sessionId,
      botKey: null,
      botId: null,
      botName: null,
      hostId: closed.hostId,
      hostLabel,
      title: closed.title,
      summary: closed.path,
      status: 'idle',
      settledState: 'settled',
      settledAt: closed.closedAt,
      archiveBaseline: closed.archiveBaseline,
      unread: false,
      lastActivityAt: closed.closedAt,
      repoName: closed.projectName,
      branch: closed.branchBadge ?? '',
      path: closed.path,
      selected: false,
      target: {
        kind: 'closed_session',
        sessionId: closed.sessionId,
        ...(closed.providerSessionId ? { providerSessionId: closed.providerSessionId } : {}),
        workspaceId: closed.workspaceId,
        hostId: closed.hostId,
        ...(closed.physicalHostId ? { physicalHostId: closed.physicalHostId } : {}),
        ...(closed.agent ? { agent: closed.agent } : {}),
        ...(closed.isStructuredChat !== undefined
          ? { isStructuredChat: closed.isStructuredChat }
          : {}),
        ...(closed.filePath ? { filePath: closed.filePath } : {}),
        ...(closed.resumeCommand ? { resumeCommand: closed.resumeCommand } : {}),
        ...(closed.hostPairingRevision !== undefined
          ? { hostPairingRevision: closed.hostPairingRevision }
          : {}),
        cwd: closed.path
      }
    }
  }
}
