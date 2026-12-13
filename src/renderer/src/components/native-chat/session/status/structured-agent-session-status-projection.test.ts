import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { makeStructuredChatTab } from '@/store/slices/tabs/tab-group.test-fixture'
import type { AgentSessionStatusSummary } from '../../../../../../shared/agent-session/agent-session-wire'
import { chatPaneKey } from '../../../../../../shared/agent-session/view/structured-agent-session-projection'
import { isStructuredTab } from '../../../../../../shared/agent-session/view/structured-agent-session-tab'
import {
  AGENT_STATUS_STALE_AFTER_MS,
  isAgentStatusFresh
} from '../../../../../../shared/agent-status/contracts/agent-status-freshness'
import { resolveAgentRowState } from '../../../../../../shared/agent-status/presentation/agent-row-decay-state'
import { projectStatus } from './structured-agent-session-status-projection'
import type { StructuredTab } from './structured-agent-session-tabs'

const chatTab = makeStructuredChatTab({
  id: 'chat-tab',
  entityId: 'session-1',
  worktreeId: 'wt-1',
  agentSessionAgent: 'claude',
  label: 'Claude'
})
if (!isStructuredTab(chatTab)) {
  throw new Error('fixture is not a chat tab')
}
const tab: StructuredTab = chatTab
const paneKey = chatPaneKey(tab.entityId)
const openedAt = Date.UTC(2026, 0, 15, 12, 0, 0)

function summary(overrides: Partial<AgentSessionStatusSummary> = {}): AgentSessionStatusSummary {
  return {
    sessionId: tab.entityId,
    workspaceId: tab.worktreeId,
    agent: 'claude',
    status: null,
    latestPrompt: '',
    updatedAt: openedAt,
    ...overrides
  }
}

function project(
  next: AgentSessionStatusSummary | null,
  failedAt: number | null = null
): ReturnType<typeof useAppStore.getState>['agentStatusByPaneKey'] {
  useAppStore
    .getState()
    .transactAgentStatuses((transaction) => projectStatus(transaction, tab, next, 'live', failedAt))
  return useAppStore.getState().agentStatusByPaneKey
}

const sidebarRows = () =>
  useAppStore
    .getState()
    .agentStatusByPaneKey.projection.list(tab.worktreeId)
    .map((row) => row.paneKey)

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(openedAt)
  useAppStore.setState({ unifiedTabsByWorktree: { [tab.worktreeId]: [tab] } })
  useAppStore.getState().transactAgentStatuses((transaction) => {
    transaction.getState().removeAgentStatus(paneKey)
  })
})

afterEach(() => {
  vi.useRealTimers()
})

it('shows a chat with no request yet as an idle session-boundary row, updated in place by the first send', () => {
  expect(project(summary()).get(paneKey)).toMatchObject({
    state: 'done',
    prompt: '',
    sessionBoundary: true,
    tabId: tab.id,
    worktreeId: tab.worktreeId
  })
  expect(sidebarRows()).toEqual([paneKey])
  // An unchanged host tick must not write the store.
  const before = useAppStore.getState().agentStatusByPaneKey
  expect(project(summary())).toBe(before)
  const sent = project(
    summary({ status: 'working', latestPrompt: 'hello', updatedAt: openedAt + 1 })
  ).get(paneKey)
  expect(sent).toMatchObject({ state: 'working', prompt: 'hello', sessionBoundary: false })
  expect(sidebarRows()).toEqual([paneKey])
})

it('still removes the row when the host knows no session and publishes a failed launch', () => {
  project(summary())
  expect(project(null).get(paneKey)).toBeUndefined()
  const failed = project(summary(), 500).get(paneKey)
  expect(failed).toMatchObject({ state: 'done', mainAgent: { outcome: 'failure' } })
})

it('keeps the opened time when the host republishes a chat that has no request yet', () => {
  project(summary())
  const republished = project(summary({ model: 'opus', updatedAt: openedAt + 60_000 })).get(paneKey)
  expect(republished).toMatchObject({ model: 'opus', stateStartedAt: openedAt })
})

it('accepts an authoritative harness switch on reconnect within 30 minutes without terminal child suppression', () => {
  project(
    summary({ agent: 'claude', status: 'working', latestPrompt: 'hello', updatedAt: openedAt + 1 })
  )
  const switched = project(
    summary({ agent: 'codex', status: 'idle', latestPrompt: 'hello', updatedAt: openedAt + 5_000 })
  )
  expect(switched.get(paneKey)?.agentType).toBe('codex')
  expect(switched.projection.tabBar().tabAgentTypesByTabId[tab.id]).toBe('codex')
})

const remoteChatTab = makeStructuredChatTab({
  id: 'remote-chat-tab',
  entityId: 'remote-session-1',
  worktreeId: 'wt-remote',
  agentSessionAgent: 'claude',
  label: 'Remote Claude',
  executionHostId: 'runtime:peer-1'
})
if (!isStructuredTab(remoteChatTab)) {
  throw new Error('fixture is not a remote chat tab')
}
const remoteTab: StructuredTab = remoteChatTab
const remotePaneKey = chatPaneKey(remoteTab.entityId)

function remoteSummary(
  overrides: Partial<AgentSessionStatusSummary> = {}
): AgentSessionStatusSummary {
  return {
    sessionId: remoteTab.entityId,
    workspaceId: remoteTab.worktreeId,
    agent: 'claude',
    status: 'idle',
    latestPrompt: 'remote task',
    updatedAt: openedAt,
    ...overrides
  }
}

function projectRemote(
  next: AgentSessionStatusSummary | null,
  observation: 'live' | 'unverifiable' = 'live'
) {
  useAppStore.setState({ unifiedTabsByWorktree: { [remoteTab.worktreeId]: [remoteTab] } })
  useAppStore
    .getState()
    .transactAgentStatuses((transaction) =>
      projectStatus(transaction, remoteTab, next, observation, null)
    )
  return useAppStore.getState().agentStatusByPaneKey
}

it('stamps first local receipt for paired-host summaries so skewed clocks keep failed fresh without extending leases', () => {
  useAppStore.getState().transactAgentStatuses((transaction) => {
    transaction.getState().removeAgentStatus(remotePaneKey)
  })
  const skewedSlowAt = openedAt - AGENT_STATUS_STALE_AFTER_MS - 60_000

  // Remote host clock is 31m behind local now: fresh failed summary must still project as fresh.
  const first = projectRemote(
    remoteSummary({
      status: 'idle',
      turnOutcome: 'failure',
      updatedAt: skewedSlowAt,
      statusStartedAt: skewedSlowAt
    })
  ).get(remotePaneKey)
  expect(first?.mirroredEvidenceReceivedAt).toBe(openedAt)
  expect(first && isAgentStatusFresh(first, openedAt)).toBe(true)
  expect(
    useAppStore.getState().agentStatusByPaneKey.projection.summary(remoteTab.worktreeId).hasFailed
  ).toBe(true)

  // Re-delivering the exact same authority evidence 10m later must NOT renew its local receipt lease.
  vi.setSystemTime(openedAt + 10 * 60_000)
  const repeated = projectRemote(
    remoteSummary({
      status: 'idle',
      turnOutcome: 'failure',
      model: 'opus',
      updatedAt: skewedSlowAt,
      statusStartedAt: skewedSlowAt
    })
  ).get(remotePaneKey)
  expect(repeated?.mirroredEvidenceReceivedAt).toBe(openedAt)
  expect(repeated && isAgentStatusFresh(repeated, openedAt + AGENT_STATUS_STALE_AFTER_MS + 1)).toBe(
    false
  )

  // Remote host clock 31m ahead of local now must expire on the local clock after 30m, not 60m+.
  vi.setSystemTime(openedAt)
  const skewedFastAt = openedAt + AGENT_STATUS_STALE_AFTER_MS + 60_000
  const fast = projectRemote(
    remoteSummary({
      status: 'working',
      updatedAt: skewedFastAt,
      statusStartedAt: skewedFastAt
    })
  ).get(remotePaneKey)
  expect(fast?.mirroredEvidenceReceivedAt).toBe(openedAt)
  expect(fast && isAgentStatusFresh(fast, openedAt + AGENT_STATUS_STALE_AFTER_MS + 60_000)).toBe(
    false
  )
})

it('marks disconnected unverifiable working and attention leads unconfirmed so worktree rollup stops claiming live activity', () => {
  useAppStore.getState().transactAgentStatuses((transaction) => {
    transaction.getState().removeAgentStatus(remotePaneKey)
  })

  // Live working turn on paired host projects working.
  const workingSummary = remoteSummary({
    status: 'working',
    hostExecutionOwned: true,
    updatedAt: openedAt,
    statusStartedAt: openedAt
  })
  projectRemote(workingSummary, 'live')
  expect(
    useAppStore.getState().agentStatusByPaneKey.projection.summary(remoteTab.worktreeId)
      .hasLiveWorking
  ).toBe(true)

  // Disconnect turns observation unverifiable: must stop reporting live working and bump epoch.
  const epochBeforeDisconnect = useAppStore.getState().agentStatusEpoch
  const disconnectedWorking = projectRemote(
    { ...workingSummary, hostExecutionOwned: undefined },
    'unverifiable'
  ).get(remotePaneKey)
  expect(disconnectedWorking?.state).toBe('working')
  expect(disconnectedWorking?.restoredUnconfirmed).toBe(true)
  expect(disconnectedWorking?.structuredHostOwned).toBeUndefined()
  expect(disconnectedWorking && isAgentStatusFresh(disconnectedWorking, openedAt)).toBe(false)
  expect(disconnectedWorking && resolveAgentRowState(disconnectedWorking, openedAt, false)).toBe(
    'idle'
  )
  expect(
    useAppStore.getState().agentStatusByPaneKey.projection.summary(remoteTab.worktreeId)
      .hasLiveWorking
  ).toBe(false)
  expect(useAppStore.getState().agentStatusEpoch).toBeGreaterThan(epochBeforeDisconnect)

  // Disconnect while attention/permission also stops claiming live permission.
  const attentionSummary = remoteSummary({
    status: 'attention',
    updatedAt: openedAt + 1_000,
    statusStartedAt: openedAt + 1_000
  })
  projectRemote(attentionSummary, 'live')
  expect(
    useAppStore.getState().agentStatusByPaneKey.projection.summary(remoteTab.worktreeId)
      .hasPermission
  ).toBe(true)

  const disconnectedAttention = projectRemote(attentionSummary, 'unverifiable').get(remotePaneKey)
  expect(disconnectedAttention?.restoredUnconfirmed).toBe(true)
  expect(
    useAppStore.getState().agentStatusByPaneKey.projection.summary(remoteTab.worktreeId)
      .hasPermission
  ).toBe(false)

  // Reconnect restores live observation and clears restoredUnconfirmed.
  const reconnected = projectRemote(attentionSummary, 'live').get(remotePaneKey)
  expect(reconnected?.restoredUnconfirmed).toBeUndefined()
  expect(
    useAppStore.getState().agentStatusByPaneKey.projection.summary(remoteTab.worktreeId)
      .hasPermission
  ).toBe(true)

  // A settled failure remains visible on disconnect rather than being marked unconfirmed live work.
  const failedSummary = remoteSummary({
    status: 'idle',
    turnOutcome: 'failure',
    updatedAt: openedAt + 2_000,
    statusStartedAt: openedAt + 2_000
  })
  projectRemote(failedSummary, 'live')
  const disconnectedFailure = projectRemote(failedSummary, 'unverifiable').get(remotePaneKey)
  expect(disconnectedFailure?.restoredUnconfirmed).toBeUndefined()
  expect(disconnectedFailure && isAgentStatusFresh(disconnectedFailure, openedAt)).toBe(true)
  expect(
    useAppStore.getState().agentStatusByPaneKey.projection.summary(remoteTab.worktreeId).hasFailed
  ).toBe(true)
})

it('advances monotonic observation revisions on paired hosts so conversation continuity records late providerSession and state transitions (B1)', () => {
  useAppStore.setState({ agentConversationsByPaneKey: {} })
  useAppStore.getState().transactAgentStatuses((transaction) => {
    transaction.getState().removeAgentStatus(remotePaneKey)
  })

  // Frame 1: session boundary without providerSession.
  const opened = projectRemote(
    remoteSummary({
      status: null,
      latestPrompt: '',
      updatedAt: openedAt
    })
  ).get(remotePaneKey)
  const firstRevision = opened?.observation?.revision ?? 0
  expect(firstRevision).toBeGreaterThan(0)
  expect(useAppStore.getState().agentConversationsByPaneKey[remotePaneKey]).toMatchObject({
    paneKey: remotePaneKey,
    agent: 'claude',
    continuity: { state: 'done' }
  })
  expect(
    useAppStore.getState().agentConversationsByPaneKey[remotePaneKey]?.providerSession
  ).toBeUndefined()

  // Frame 2: working turn with late-arriving providerSession.
  const providerSession = { key: 'session_id' as const, id: 'provider-1' }
  const working = projectRemote(
    remoteSummary({
      status: 'working',
      latestPrompt: 'ship fix',
      providerSession,
      updatedAt: openedAt + 1_000
    })
  ).get(remotePaneKey)
  const secondRevision = working?.observation?.revision ?? 0
  expect(secondRevision).toBeGreaterThan(firstRevision)
  expect(useAppStore.getState().agentConversationsByPaneKey[remotePaneKey]).toMatchObject({
    providerSession,
    continuity: { state: 'working' }
  })

  // Frame 3: settled done keeps providerSession and advances continuity state.
  const settled = projectRemote(
    remoteSummary({
      status: 'idle',
      turnOutcome: 'success',
      latestPrompt: 'ship fix',
      providerSession,
      updatedAt: openedAt + 2_000
    })
  ).get(remotePaneKey)
  expect(settled?.observation?.revision ?? 0).toBeGreaterThan(secondRevision)
  expect(useAppStore.getState().agentConversationsByPaneKey[remotePaneKey]).toMatchObject({
    providerSession,
    continuity: { state: 'done' }
  })
})

it('revokes live child claims on disconnect while retaining confirmed main-agent failure until its original freshness deadline (B3)', () => {
  useAppStore.getState().transactAgentStatuses((transaction) => {
    transaction.getState().removeAgentStatus(remotePaneKey)
  })

  const workingChild = {
    id: 'child-1',
    kind: 'agent' as const,
    membership: 'live' as const,
    state: 'working' as const,
    firstObservedAt: openedAt,
    observedAt: openedAt,
    stoppable: false,
    invocation: { invocationId: 'inv-1', generation: 1 }
  }
  const waitingChild = {
    ...workingChild,
    id: 'child-2',
    state: 'waiting' as const
  }

  // Lead failed while a waiting child is still live: connected shows permission + failed.
  const failedWithChild = remoteSummary({
    status: 'idle',
    turnOutcome: 'failure',
    hostExecutionOwned: true,
    children: [waitingChild],
    updatedAt: openedAt,
    statusStartedAt: openedAt
  })
  const liveRow = projectRemote(failedWithChild, 'live').get(remotePaneKey)
  expect(liveRow?.state).toBe('waiting')
  expect(liveRow?.mirroredEvidenceReceivedAt).toBe(openedAt)
  expect(
    useAppStore.getState().agentStatusByPaneKey.projection.summary(remoteTab.worktreeId)
  ).toMatchObject({ hasPermission: true, hasFailed: true })

  // Disconnect revokes yellow/blue live child claims but preserves main-agent failure without renewing receipt.
  vi.setSystemTime(openedAt + 5 * 60_000)
  const disconnected = projectRemote(
    { ...failedWithChild, hostExecutionOwned: undefined },
    'unverifiable'
  ).get(remotePaneKey)
  expect(disconnected?.state).toBe('done')
  expect(disconnected?.restoredUnconfirmed).toBeUndefined()
  expect(disconnected?.subagentObservation).toBe('unverifiable')
  expect(disconnected?.mirroredEvidenceReceivedAt).toBe(openedAt)
  expect(disconnected && isAgentStatusFresh(disconnected, openedAt + 5 * 60_000)).toBe(true)
  expect(
    useAppStore.getState().agentStatusByPaneKey.projection.summary(remoteTab.worktreeId)
  ).toMatchObject({
    hasPermission: false,
    hasLiveWorking: false,
    hasLiveMonitoring: false,
    hasFailed: true
  })

  // Original freshness deadline still expires the retained failure without lease extension.
  expect(
    disconnected && isAgentStatusFresh(disconnected, openedAt + AGENT_STATUS_STALE_AFTER_MS + 1)
  ).toBe(false)

  // Working child under a failed lead also revokes live working on disconnect while keeping failure fresh.
  vi.setSystemTime(openedAt)
  const failedWithWorkingChild = remoteSummary({
    status: 'idle',
    turnOutcome: 'failure',
    children: [workingChild],
    updatedAt: openedAt + 1_000,
    statusStartedAt: openedAt + 1_000
  })
  expect(projectRemote(failedWithWorkingChild, 'live').get(remotePaneKey)?.state).toBe('working')
  const disconnectedWorkingChild = projectRemote(failedWithWorkingChild, 'unverifiable').get(
    remotePaneKey
  )
  expect(disconnectedWorkingChild?.state).toBe('done')
  expect(disconnectedWorkingChild?.restoredUnconfirmed).toBeUndefined()
  expect(disconnectedWorkingChild && isAgentStatusFresh(disconnectedWorkingChild, openedAt)).toBe(
    true
  )
  expect(
    useAppStore.getState().agentStatusByPaneKey.projection.summary(remoteTab.worktreeId)
  ).toMatchObject({ hasLiveWorking: false, hasFailed: true })

  // Non-fault child-held lead must NOT fabricate completion on disconnect.
  const succeededWithWorkingChild = remoteSummary({
    status: 'idle',
    turnOutcome: 'success',
    children: [workingChild],
    updatedAt: openedAt + 6 * 60_000,
    statusStartedAt: openedAt + 6 * 60_000
  })
  projectRemote(succeededWithWorkingChild, 'live')
  const disconnectedSuccessChild = projectRemote(succeededWithWorkingChild, 'unverifiable').get(
    remotePaneKey
  )
  expect(disconnectedSuccessChild?.state).toBe('working')
  expect(disconnectedSuccessChild?.restoredUnconfirmed).toBe(true)
  expect(
    useAppStore.getState().agentStatusByPaneKey.projection.summary(remoteTab.worktreeId)
  ).toMatchObject({ hasLiveWorking: false, hasLiveDone: false, hasFailed: false })
})

it('drops unverifiable Codex awaitsAnswer on disconnect while preserving confirmed main-agent failure until original deadline (B3)', () => {
  useAppStore.getState().transactAgentStatuses((transaction) => {
    transaction.getState().removeAgentStatus(remotePaneKey)
  })

  const codexFailedAwaitingAnswer = remoteSummary({
    agent: 'codex',
    status: 'idle',
    turnOutcome: 'failure',
    awaitsAnswer: true,
    hostExecutionOwned: true,
    updatedAt: openedAt,
    statusStartedAt: openedAt
  })

  // Online: permission/waiting retains priority over failure.
  const liveRow = projectRemote(codexFailedAwaitingAnswer, 'live').get(remotePaneKey)
  expect(liveRow?.state).toBe('waiting')
  expect(liveRow?.mirroredEvidenceReceivedAt).toBe(openedAt)
  expect(
    useAppStore.getState().agentStatusByPaneKey.projection.summary(remoteTab.worktreeId)
  ).toMatchObject({ hasPermission: true })

  // Disconnected within freshness: unverifiable awaitsAnswer drops and confirmed failure surfaces without restoredUnconfirmed.
  vi.setSystemTime(openedAt + 5 * 60_000)
  const disconnected = projectRemote(
    { ...codexFailedAwaitingAnswer, hostExecutionOwned: undefined },
    'unverifiable'
  ).get(remotePaneKey)
  expect(disconnected?.state).toBe('done')
  expect(disconnected?.mainAgent).toMatchObject({ state: 'done', outcome: 'failure' })
  expect(disconnected?.restoredUnconfirmed).toBeUndefined()
  expect(disconnected?.mirroredEvidenceReceivedAt).toBe(openedAt)
  expect(disconnected && isAgentStatusFresh(disconnected, openedAt + 5 * 60_000)).toBe(true)
  expect(
    useAppStore.getState().agentStatusByPaneKey.projection.summary(remoteTab.worktreeId)
  ).toMatchObject({ hasPermission: false, hasFailed: true })

  // After original 30m receipt expires: failure expires cleanly.
  const expiredNow = openedAt + AGENT_STATUS_STALE_AFTER_MS + 1
  vi.setSystemTime(expiredNow)
  expect(disconnected && isAgentStatusFresh(disconnected, expiredNow)).toBe(false)
  const afterExpiry = projectRemote(
    { ...codexFailedAwaitingAnswer, hostExecutionOwned: undefined },
    'unverifiable'
  ).get(remotePaneKey)
  expect(afterExpiry?.mirroredEvidenceReceivedAt).toBe(openedAt)
  expect(
    useAppStore.getState().agentStatusByPaneKey.projection.summary(remoteTab.worktreeId)
  ).toMatchObject({ hasPermission: false, hasFailed: false })

  // Non-fault awaitsAnswer still becomes restoredUnconfirmed on disconnect rather than fabricating done.
  vi.setSystemTime(openedAt + 6 * 60_000)
  const codexSuccessAwaitingAnswer = remoteSummary({
    agent: 'codex',
    status: 'idle',
    turnOutcome: 'success',
    awaitsAnswer: true,
    updatedAt: openedAt + 6 * 60_000,
    statusStartedAt: openedAt + 6 * 60_000
  })
  projectRemote(codexSuccessAwaitingAnswer, 'live')
  const disconnectedSuccess = projectRemote(codexSuccessAwaitingAnswer, 'unverifiable').get(
    remotePaneKey
  )
  expect(disconnectedSuccess?.state).toBe('waiting')
  expect(disconnectedSuccess?.restoredUnconfirmed).toBe(true)
  expect(
    useAppStore.getState().agentStatusByPaneKey.projection.summary(remoteTab.worktreeId)
  ).toMatchObject({ hasPermission: false, hasLiveDone: false, hasFailed: false })
})
