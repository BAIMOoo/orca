import { isExecutionHostForWorktree } from '@/lib/workspace/ownership/qualified-worktree-execution-owner'
import {
  hostlessChatsAreLocal,
  recordedWorkspaceOwner
} from '@/lib/workspace/ownership/recorded-workspace-owner'
import type { WorktreeRuntimeOwnerState } from '@/lib/workspace/ownership/worktree-runtime-owner-state'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { OWNER_UNMADE_HOME_ID } from '../../../../shared/bots/bot-chat-tree-homes'
import { botHomePlaceholderAccount } from '../../../../shared/bots/bot-home-of'
import { isHostedBotChatTab } from '../../../../shared/bots/bot-home-tab'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import {
  parseLegacyNumericPaneKey,
  parsePaneKey
} from '../../../../shared/workspace-layout/stable-pane-id'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { isMinimalSidebarHomeChat } from './minimal-sidebar-row-classification'
import type { MinimalSidebarRow, MinimalSidebarStatus } from './minimal-sidebar-types'

export type MinimalSidebarTabDisplayStatus = MinimalSidebarStatus | 'settled'
export type MinimalTabStatusTabType = 'agent-session' | 'terminal'
export type MinimalTabStatusTab = Pick<
  Tab,
  'id' | 'entityId' | 'contentType' | 'worktreeId' | 'executionHostId'
>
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

function getOrCreate<K, V>(map: Map<K, V>, key: K, create: () => V): V {
  const existing = map.get(key)
  if (existing !== undefined) {
    return existing
  }
  const created = create()
  map.set(key, created)
  return created
}

type TypeBucket = {
  readonly byTabId: Map<string, MinimalTabStatusTab[]>
  readonly byEntityId: Map<string, MinimalTabStatusTab[]>
}
type WorkspaceTabBucket = Record<MinimalTabStatusTabType, TypeBucket> & {
  readonly ambiguousTabs: WeakSet<MinimalTabStatusTab>
}

function indexWorkspaceTabs(
  unifiedTabsByWorktree: Readonly<Record<string, readonly MinimalTabStatusTab[]>>
): Map<string, WorkspaceTabBucket> {
  const buckets = new Map<string, WorkspaceTabBucket>()
  for (const [workspaceId, tabs] of Object.entries(unifiedTabsByWorktree)) {
    if (!tabs?.length) {
      continue
    }
    const bucket: WorkspaceTabBucket = {
      'agent-session': { byTabId: new Map(), byEntityId: new Map() },
      terminal: { byTabId: new Map(), byEntityId: new Map() },
      ambiguousTabs: new WeakSet()
    }
    let hasEligible = false
    for (const tab of tabs) {
      if (
        tab.worktreeId !== workspaceId ||
        (tab.contentType !== 'agent-session' && tab.contentType !== 'terminal')
      ) {
        continue
      }
      hasEligible = true
      const typed = bucket[tab.contentType]
      const byId = getOrCreate(typed.byTabId, tab.id, () => [])
      // Reject colliding (contentType, id, entityId) entries inside one workspace so hosts never alias.
      for (const prior of byId) {
        if (prior.entityId === tab.entityId) {
          bucket.ambiguousTabs.add(prior)
          bucket.ambiguousTabs.add(tab)
        }
      }
      byId.push(tab)
      if (tab.entityId) {
        getOrCreate(typed.byEntityId, tab.entityId, () => []).push(tab)
      }
    }
    if (hasEligible) {
      buckets.set(workspaceId, bucket)
    }
  }
  return buckets
}

function resolveVerifiedTabHost(
  ownerState: WorktreeRuntimeOwnerState,
  tab: MinimalTabStatusTab,
  cache: Map<string, ExecutionHostId | null>
): ExecutionHostId | null {
  if (tab.executionHostId) {
    return tab.executionHostId
  }
  let recorded = cache.get(tab.worktreeId)
  if (recorded === undefined) {
    const owner = recordedWorkspaceOwner(ownerState, tab.worktreeId)
    const restored = ownerState.restoredRuntimeHostIdByWorkspaceSessionKey?.[tab.worktreeId]
    recorded =
      owner === LOCAL_EXECUTION_HOST_ID && restored && restored !== LOCAL_EXECUTION_HOST_ID
        ? null
        : owner
    cache.set(tab.worktreeId, recorded)
  }
  return !recorded ||
    (tab.contentType === 'agent-session' && !structuredAgentSessionTargetForHost(recorded))
    ? null
    : recorded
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
      const bucket = buckets.get(target.worktreeId)
      const candidates = !bucket
        ? undefined
        : target.isStructuredChat
          ? target.sessionId
            ? bucket['agent-session'].byEntityId.get(target.sessionId)
            : bucket['agent-session'].byTabId.get(target.tabId)
          : bucket.terminal.byTabId.get(target.tabId)
      for (const tab of candidates ?? []) {
        if (bucket && hostMatches(target.worktreeId, target.hostId, tab)) {
          recordTab(bucket, tab, status)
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
      const pane = parsePaneKey(chat.run.paneKey) ?? parseLegacyNumericPaneKey(chat.run.paneKey)
      const runBucket = pane ? buckets.get(chat.run.worktreeId) : undefined
      if (!pane || !runBucket) {
        continue
      }
      const seen = new Set<MinimalTabStatusTab>()
      const matched = [
        ...(runBucket.terminal.byEntityId.get(pane.tabId) ?? []),
        ...(runBucket.terminal.byTabId.get(pane.tabId) ?? [])
      ].filter((tab) => {
        if (seen.has(tab)) {
          return false
        }
        seen.add(tab)
        return hostMatches(chat.run!.worktreeId!, bot.hostId, tab)
      })
      if (matched.length === 1) {
        recordTab(runBucket, matched[0]!, status)
      }
    }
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
