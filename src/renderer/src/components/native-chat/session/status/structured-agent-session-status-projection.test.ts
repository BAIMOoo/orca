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
