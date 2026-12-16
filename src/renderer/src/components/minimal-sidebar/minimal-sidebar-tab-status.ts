import { isExecutionHostForWorktree } from '@/lib/workspace/ownership/qualified-worktree-execution-owner'
import { hostlessChatsAreLocal } from '@/lib/workspace/ownership/recorded-workspace-owner'
import type { WorktreeRuntimeOwnerState } from '@/lib/workspace/ownership/worktree-runtime-owner-state'
import { OWNER_UNMADE_HOME_ID } from '../../../../shared/bots/bot-chat-tree-homes'
import { botHomePlaceholderAccount } from '../../../../shared/bots/bot-home-of'
import { isHostedBotChatTab } from '../../../../shared/bots/bot-home-tab'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { MinimalSidebarSessionTabBinding } from './minimal-sidebar-project-membership'
import {
  isMinimalSidebarHomeChat,
  minimalSidebarRowSettlementKey
} from './minimal-sidebar-row-classification'
import {
  getOrCreate,
  indexWorkspaceTabs,
  matchAutomationRunTerminal,
  resolveVerifiedTabHost,
  type MinimalTabStatusTab,
  type MinimalTabStatusTabType,
  type MinimalTabStatusTerminalLayouts,
  type WorkspaceTabBucket
} from './minimal-sidebar-tab-status-targets'
import type { MinimalSidebarRow, MinimalSidebarStatus } from './minimal-sidebar-types'

export type {
  MinimalTabStatusTab,
  MinimalTabStatusTabType
} from './minimal-sidebar-tab-status-targets'

export type MinimalSidebarTabDisplayStatus = MinimalSidebarStatus | 'settled'
export type MinimalTabStatusQuery = {
  readonly worktreeId: string
  readonly tabType: MinimalTabStatusTabType
  readonly unifiedTabId: string
  readonly entityId: string
}
type WorkspaceStatusMap = Map<
  MinimalTabStatusTabType,
  Map<string, Map<string, MinimalSidebarTabDisplayStatus>>
>
export type MinimalSidebarTabStatusIndex = {
  readonly byWorkspace: ReadonlyMap<string, WorkspaceStatusMap>
}
export type MinimalTabStatusIndexInput = {
  readonly activeRows: readonly MinimalSidebarRow[]
  readonly settledRows: readonly MinimalSidebarRow[]
  readonly unifiedTabsByWorktree: Readonly<Record<string, readonly MinimalTabStatusTab[]>>
  readonly terminalLayoutsByTabId?: MinimalTabStatusTerminalLayouts
  readonly sessionTabBindingsBySettlementKey?: ReadonlyMap<
    string,
    readonly MinimalSidebarSessionTabBinding[]
  >
  readonly ownerState: WorktreeRuntimeOwnerState
}

const DISPLAY_STATUS_RANK: Record<MinimalSidebarTabDisplayStatus, number> = {
  needs_you: 5,
  failed: 4,
  working: 3,
  done_unread: 2,
  idle: 1,
  settled: 0
}

export function conversationDisplayState(
  row: Pick<MinimalSidebarRow, 'kind' | 'status' | 'settledState' | 'unread'>
): Pick<MinimalSidebarRow, 'status' | 'settledState'> {
  if (row.settledState === 'settled' || row.kind === 'closed_session') {
    return { status: 'idle', settledState: 'settled' }
  }
  if (row.status === 'done_unread' && !row.unread) {
    return { status: 'idle' }
  }
  return {
    status: row.status,
    ...(row.status === 'done_unread' && row.unread ? { settledState: 'unread' } : {})
  }
}

export function minimalSidebarRowDisplayStatus(
  row: Pick<MinimalSidebarRow, 'kind' | 'status' | 'settledState' | 'unread'>
): MinimalSidebarTabDisplayStatus {
  const display = conversationDisplayState(row)
  return display.settledState === 'settled' ? 'settled' : display.status
}

export function mergeMinimalTabDisplayStatus(
  current: MinimalSidebarTabDisplayStatus | undefined,
  next: MinimalSidebarTabDisplayStatus
): MinimalSidebarTabDisplayStatus {
  return current && DISPLAY_STATUS_RANK[current] >= DISPLAY_STATUS_RANK[next] ? current : next
}

function realBotSessionId(value: string | null | undefined): string | null {
  const id = value?.trim()
  return id && id !== OWNER_UNMADE_HOME_ID && botHomePlaceholderAccount(id) === null ? id : null
}

type WinningRunPane = {
  readonly bucket: WorkspaceTabBucket
  readonly tab: MinimalTabStatusTab
  readonly status: MinimalSidebarTabDisplayStatus
  readonly lastActiveAt: number
  readonly lastActivityAt: number
  readonly runId: string
}

function isNewerRunPane(candidate: WinningRunPane, previous: WinningRunPane | undefined): boolean {
  if (!previous) {
    return true
  }
  if (candidate.lastActiveAt !== previous.lastActiveAt) {
    return candidate.lastActiveAt > previous.lastActiveAt
  }
  if (candidate.lastActivityAt !== previous.lastActivityAt) {
    return candidate.lastActivityAt > previous.lastActivityAt
  }
  return candidate.runId > previous.runId
}

export function buildMinimalTabStatusIndex(
  input: MinimalTabStatusIndexInput
): MinimalSidebarTabStatusIndex {
  const byWorkspace = new Map<string, WorkspaceStatusMap>()
  const buckets = indexWorkspaceTabs(input.unifiedTabsByWorktree)
  if (buckets.size === 0) {
    return { byWorkspace }
  }
  const ownerCache = new Map<string, ExecutionHostId | null>()
  const hostlessCache = new Map<string, () => boolean>()
  const winningRunByPane = new Map<string, WinningRunPane>()

  const recordTab = (
    bucket: WorkspaceTabBucket,
    tab: MinimalTabStatusTab,
    status: MinimalSidebarTabDisplayStatus
  ): void => {
    if (
      bucket.ambiguousTabs.has(tab) ||
      (tab.contentType !== 'agent-session' && tab.contentType !== 'terminal')
    ) {
      return
    }
    const byType = getOrCreate(byWorkspace, tab.worktreeId, () => new Map())
    const byTabId = getOrCreate(byType, tab.contentType, () => new Map())
    const byEntity = getOrCreate(byTabId, tab.id, () => new Map())
    byEntity.set(tab.entityId, mergeMinimalTabDisplayStatus(byEntity.get(tab.entityId), status))
  }

  const hostMatches = (
    worktreeId: string,
    rowHostId: ExecutionHostId,
    tab: MinimalTabStatusTab
  ) => {
    const tabHost = resolveVerifiedTabHost(input.ownerState, tab, ownerCache)
    return (
      tabHost !== null &&
      isExecutionHostForWorktree(input.ownerState, worktreeId, rowHostId, tabHost)
    )
  }

  const matchBotSession = (
    bot: Extract<MinimalSidebarRow['target'], { kind: 'bot_home' | 'chat' }>['bot'],
    sessionId: string | null,
    status: MinimalSidebarTabDisplayStatus
  ): void => {
    const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
    const bucket = sessionId ? buckets.get(workspaceId) : undefined
    const candidates = sessionId ? bucket?.['agent-session'].byEntityId.get(sessionId) : undefined
    if (!bucket || !candidates) {
      return
    }
    const hostlessLocal = getOrCreate(hostlessCache, workspaceId, () =>
      hostlessChatsAreLocal(input.ownerState, workspaceId)
    )
    for (const tab of candidates) {
      if (isHostedBotChatTab(tab, bot, hostlessLocal)) {
        recordTab(bucket, tab, status)
      }
    }
  }

  for (const row of [...input.activeRows, ...input.settledRows]) {
    const { target } = row
    if (target.kind === 'closed_session') {
      continue
    }
    const status = minimalSidebarRowDisplayStatus(row)
    if (target.kind === 'session') {
      const bindings = input.sessionTabBindingsBySettlementKey?.get(
        minimalSidebarRowSettlementKey(row)
      ) ?? [target]
      for (const binding of bindings) {
        const bucket = buckets.get(binding.worktreeId)
        const candidates = !bucket
          ? undefined
          : binding.isStructuredChat
            ? binding.sessionId
              ? bucket['agent-session'].byEntityId.get(binding.sessionId)
              : bucket['agent-session'].byTabId.get(binding.tabId)
            : bucket.terminal.byTabId.get(binding.tabId)
        for (const tab of candidates ?? []) {
          if (bucket && hostMatches(binding.worktreeId, binding.hostId, tab)) {
            recordTab(bucket, tab, status)
          }
        }
      }
      continue
    }
    if (target.kind === 'bot_home') {
      matchBotSession(target.bot, realBotSessionId(target.bot.chatSessionId), status)
      continue
    }
    const { bot, chat } = target
    const isOwnLiveHome = isMinimalSidebarHomeChat(row) && !chat.closed && !chat.homeOf
    const ownerHomeId = realBotSessionId(bot.chatSessionId)
    const sessionId =
      realBotSessionId(chat.liveSessionId) ??
      (isOwnLiveHome
        ? (ownerHomeId ?? realBotSessionId(chat.chatId))
        : !chat.run
          ? realBotSessionId(chat.chatId)
          : null)
    const blockedHomeAlias =
      sessionId !== null &&
      sessionId === ownerHomeId &&
      (Boolean(chat.homeOf) || (chat.origin === 'home' && chat.closed))
    if (!blockedHomeAlias) {
      matchBotSession(bot, sessionId, status)
    }
    if (chat.run?.worktreeId && chat.run.paneKey) {
      const matchedRun = matchAutomationRunTerminal({
        worktreeId: chat.run.worktreeId,
        paneKey: chat.run.paneKey,
        botHostId: bot.hostId,
        buckets,
        terminalLayoutsByTabId: input.terminalLayoutsByTabId,
        ownerState: input.ownerState,
        ownerCache
      })
      if (matchedRun) {
        const { bucket, tab, leafId } = matchedRun
        const paneKey = `${tab.worktreeId}\u0000${tab.id}\u0000${tab.entityId}\u0000${leafId}`
        const candidate: WinningRunPane = {
          bucket,
          tab,
          status,
          lastActiveAt: chat.lastActiveAt,
          lastActivityAt: row.lastActivityAt,
          runId: chat.run.runId
        }
        if (isNewerRunPane(candidate, winningRunByPane.get(paneKey))) {
          winningRunByPane.set(paneKey, candidate)
        }
      }
    }
  }
  for (const winning of winningRunByPane.values()) {
    recordTab(winning.bucket, winning.tab, winning.status)
  }
  return { byWorkspace }
}

export function lookupMinimalTabStatus(
  index: MinimalSidebarTabStatusIndex | null,
  worktreeId: string,
  tabType: MinimalTabStatusTabType,
  unifiedTabId: string,
  entityId: string
): MinimalSidebarTabDisplayStatus | null {
  return index?.byWorkspace.get(worktreeId)?.get(tabType)?.get(unifiedTabId)?.get(entityId) ?? null
}
