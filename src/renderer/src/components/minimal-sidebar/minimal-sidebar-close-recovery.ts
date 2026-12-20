import type { WorktreeRuntimeOwnerState } from '@/lib/workspace/ownership/worktree-runtime-owner-state'
import { structuredAgentSessionOwnerForTab } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
import type {
  MinimalSidebarSettlePlan,
  MinimalSidebarSettleTabIdentity
} from './minimal-sidebar-settle-tab-close'
import type {
  MinimalSidebarClosedSession,
  MinimalSidebarRow,
  MinimalSidebarTarget
} from './minimal-sidebar-types'

export type MinimalSidebarCloseResult = 'closed' | 'not_started' | 'unconfirmed'

type HeldClose = {
  readonly phase: 'closing' | 'recovery'
  readonly row: MinimalSidebarRow
}

type RecoveryTabState = WorktreeRuntimeOwnerState & {
  readonly unifiedTabsByWorktree: Readonly<Record<string, readonly Tab[]>>
}

function hasOpenChatTab(
  { bot, chat }: Extract<MinimalSidebarTarget, { kind: 'chat' }>,
  state: RecoveryTabState
): boolean {
  const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
  return (
    state.unifiedTabsByWorktree[workspaceId]?.some(
      (tab) =>
        tab.contentType === 'agent-session' &&
        tab.worktreeId === workspaceId &&
        (tab.entityId === chat.chatId || tab.entityId === chat.liveSessionId) &&
        structuredAgentSessionOwnerForTab(state, tab) === bot.hostId
    ) ?? false
  )
}

function confirmsChatClose(previous: MinimalSidebarRow, current: MinimalSidebarRow): boolean {
  if (
    previous.target.kind !== 'chat' ||
    current.target.kind !== 'chat' ||
    !current.target.chat.closed
  ) {
    return false
  }
  return (
    !previous.target.chat.closed ||
    (current.target.chat.closedAt ?? 0) > (previous.target.chat.closedAt ?? 0)
  )
}

export function createMinimalSidebarHeldCloses() {
  let held: ReadonlyMap<string, HeldClose> = new Map()
  const listeners = new Set<() => void>()
  const publish = (next: ReadonlyMap<string, HeldClose>) => {
    held = next
    listeners.forEach((listener) => listener())
  }
  const forget = (...keys: string[]) => {
    if (keys.some((key) => held.has(key))) {
      const next = new Map(held)
      keys.forEach((key) => next.delete(key))
      publish(next)
    }
  }
  return {
    read: () => held,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    forget,
    releaseRecoveredRows: (
      rows: readonly MinimalSidebarRow[],
      liveChatBotKeys: ReadonlySet<string>,
      tabState: RecoveryTabState
    ) => {
      for (const row of rows) {
        const key = minimalSidebarRowSettlementKey(row)
        const entry = held.get(key)
        const { target, botKey } = row
        if (
          entry?.phase === 'recovery' &&
          (target.kind === 'session' ||
            (target.kind === 'chat' &&
              (confirmsChatClose(entry.row, row) ||
                hasOpenChatTab(target, tabState) ||
                (target.chat.tab === false && botKey !== null && liveChatBotKeys.has(botKey)))))
        ) {
          forget(key)
        }
      }
    },
    async settle(
      row: MinimalSidebarRow,
      plan:
        | MinimalSidebarSettlePlan
        | {
            readonly kind: 'close'
            readonly target: MinimalSidebarSettleTabIdentity
            readonly targets?: readonly MinimalSidebarSettleTabIdentity[]
          },
      close: (
        target: MinimalSidebarSettleTabIdentity,
        targets: readonly MinimalSidebarSettleTabIdentity[]
      ) => Promise<MinimalSidebarCloseResult>,
      commit: (closedTab?: MinimalSidebarSettleTabIdentity) => void
    ): Promise<boolean> {
      const key = minimalSidebarRowSettlementKey(row)
      const previous = held.get(key)
      if (plan.kind === 'blocked' || previous?.phase === 'closing') {
        return false
      }
      if (plan.kind === 'settle_only') {
        if (previous) {
          return false
        }
        commit()
        return true
      }
      const attempt: HeldClose = { phase: 'closing', row }
      publish(new Map(held).set(key, attempt))
      let result: MinimalSidebarCloseResult = 'not_started'
      try {
        result = await close(plan.target, plan.targets ?? [plan.target])
      } catch {
        // The native adapter reports optimistic removal explicitly.
      }
      if (held.get(key) !== attempt) {
        return false
      }
      if (result === 'unconfirmed') {
        publish(new Map(held).set(key, { phase: 'recovery', row }))
        return false
      }
      try {
        if (result === 'closed') {
          commit(plan.target)
          return true
        }
        return false
      } finally {
        forget(key)
      }
    }
  }
}

export const minimalSidebarHeldCloses = createMinimalSidebarHeldCloses()

export function minimalSidebarRecoveryTarget(
  row: MinimalSidebarRow
): MinimalSidebarTarget | undefined {
  const entry = minimalSidebarHeldCloses.read().get(minimalSidebarRowSettlementKey(row))
  const closed = entry?.phase === 'recovery' ? captureMinimalSidebarClosedSession(entry.row) : null
  return closed
    ? {
        kind: 'closed_session',
        workspaceId: closed.workspaceId,
        sessionId: closed.sessionId,
        hostId: closed.hostId,
        physicalHostId: closed.physicalHostId,
        isStructuredChat: true,
        agent: closed.agent
      }
    : undefined
}

export function projectMinimalSidebarHeldCloses(
  held: ReadonlyMap<string, HeldClose>,
  sessionRows: readonly MinimalSidebarRow[],
  botRows: readonly MinimalSidebarRow[]
): {
  readonly sessionRows: readonly MinimalSidebarRow[]
  readonly botRows: readonly MinimalSidebarRow[]
} {
  if (held.size === 0) {
    return { sessionRows, botRows }
  }
  const sessionKeys = new Set(sessionRows.map(minimalSidebarRowSettlementKey))
  const bots = new Map(botRows.map((row) => [minimalSidebarRowSettlementKey(row), row]))
  const sessions = [...sessionRows]
  for (const [key, entry] of held) {
    const { row } = entry
    if (row.target.kind === 'session' && !sessionKeys.has(key)) {
      sessions.push({ ...row, selected: false })
    }
    const current = bots.get(key)
    if (
      row.target.kind === 'chat' &&
      (!current || (entry.phase === 'closing' && confirmsChatClose(row, current)))
    ) {
      bots.set(key, row)
    }
  }
  return { sessionRows: sessions, botRows: [...bots.values()] }
}

export function captureMinimalSidebarClosedSession(
  row: MinimalSidebarRow
): MinimalSidebarClosedSession | null {
  const { target } = row
  if (target.kind !== 'session') {
    return null
  }
  const sessionId =
    (!target.isStructuredChat && target.providerSessionId) ||
    target.sessionId ||
    target.providerSessionId
  if (!sessionId) {
    return null
  }
  return {
    sessionId,
    ...(target.providerSessionId ? { providerSessionId: target.providerSessionId } : {}),
    workspaceId: target.worktreeId,
    hostId: row.hostId,
    ...(target.hostId !== row.hostId ? { physicalHostId: target.hostId } : {}),
    projectKey: row.projectKey ?? '',
    projectName: row.projectName ?? row.repoName,
    ...(row.branchBadge ? { branchBadge: row.branchBadge } : {}),
    title: row.title,
    ...(target.agent ? { agent: target.agent } : {}),
    isStructuredChat: target.isStructuredChat,
    path: row.path,
    lastActivityAt: row.lastActivityAt,
    archiveBaseline: { activityEventAt: row.activityEventAt, versions: row.readVersions },
    closedAt: row.lastActivityAt
  }
}
