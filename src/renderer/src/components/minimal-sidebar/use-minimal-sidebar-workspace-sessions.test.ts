// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import type { AgentSessionConversationName } from '../../../../shared/agent-session/agent-session-wire'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { Worktree } from '../../../../shared/worktree/types'

type FakeFeed = {
  names: Map<string, AgentSessionConversationName>
  listeners: Set<() => void>
  activateCount: number
  releaseCount: number
  activate: () => () => void
  subscribe: (listener: () => void) => () => void
  subscribeSession: (sessionId: string, listener: () => void) => () => void
  getNamingSnapshot: () => Map<string, AgentSessionConversationName>
  getSnapshot: () => Map<string, never>
  emit: () => void
}

const fakeFeeds = vi.hoisted(() => new Map<string, FakeFeedLike>())
type FakeFeedLike = Omit<
  FakeFeed,
  'activate' | 'subscribe' | 'subscribeSession' | 'getNamingSnapshot' | 'getSnapshot' | 'emit'
> &
  Record<string, unknown>

function feedKey(target: { kind: string; environmentId?: string }): string {
  return target.kind === 'local' ? 'local' : `environment:${target.environmentId}`
}

vi.mock(
  '@/runtime/native-chat/status/structured-agent-session-status-feed',
  async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>()
    return {
      ...actual,
      getStructuredAgentSessionStatusFeed: (target: { kind: string; environmentId?: string }) => {
        const key = feedKey(target)
        let feed = fakeFeeds.get(key)
        if (!feed) {
          const listeners = new Set<() => void>()
          const names = new Map<string, AgentSessionConversationName>()
          const fake = {
            names,
            listeners,
            activateCount: 0,
            releaseCount: 0,
            getNamingSnapshot: () => names,
            getSnapshot: () => new Map(),
            subscribe: (listener: () => void) => {
              listeners.add(listener)
              return () => listeners.delete(listener)
            },
            subscribeSession: (_sessionId: string, listener: () => void) => {
              listeners.add(listener)
              return () => listeners.delete(listener)
            },
            activate: () => {
              fake.activateCount += 1
              return () => {
                fake.releaseCount += 1
              }
            },
            emit: () => {
              for (const listener of listeners) {
                listener()
              }
            }
          }
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fake feed implements the surface the hook and name reader call.
          feed = fake as unknown as FakeFeedLike
          fakeFeeds.set(key, feed)
        }
        return feed
      }
    }
  }
)

import {
  getStructuredAgentSessionStatusFeed,
  structuredAgentSessionStatusFeedKey
} from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import {
  readWorkspaceOpenSessions,
  useMinimalSidebarWorkspaceSessions
} from './use-minimal-sidebar-workspace-sessions'

function makeTab(overrides: Partial<Tab> = {}): Tab {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Tab fixture with the fields the reader uses.
  return {
    id: 'tab-1',
    entityId: 'sess-1',
    worktreeId: 'wt-1',
    groupId: 'g',
    executionHostId: 'local',
    contentType: 'agent-session',
    label: 'Chat',
    color: null,
    customLabel: null,
    sortOrder: 0,
    createdAt: 10,
    ...overrides
  } as Tab
}

function makeState(tab: Tab): AppState {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal AppState fixture for readWorkspaceOpenSessions.
  return {
    unifiedTabsByWorktree: { 'wt-1': [tab] },
    tabsByWorktree: {},
    agentStatusByPaneKey: Object.assign(new Map(), { projection: { list: () => [] } }),
    unreadAgentCompletionPanes: {},
    unreadTerminalTabs: {},
    manuallyUnreadTurnsByPaneKey: {},
    acknowledgedAgentsByPaneKey: {}
  } as unknown as AppState
}

function feedForHost(hostId: string): FakeFeed {
  const target = structuredAgentSessionTargetForHost(hostId)
  if (!target) {
    throw new Error(`target not resolved for ${hostId}`)
  }
  getStructuredAgentSessionStatusFeed(target)
  const feed = fakeFeeds.get(structuredAgentSessionStatusFeedKey(target))
  if (!feed) {
    throw new Error(`fake feed not created for ${hostId}`)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fake feed created by the mock factory above.
  return feed as unknown as FakeFeed
}

function localFeed(): FakeFeed {
  return feedForHost('local')
}

function setNamingFor(feed: FakeFeed, note: AgentSessionConversationName | null): void {
  feed.names.clear()
  if (note) {
    feed.names.set(note.sessionId, note)
  }
}

function setNaming(note: AgentSessionConversationName | null): void {
  setNamingFor(localFeed(), note)
}

beforeEach(() => {
  fakeFeeds.clear()
})

afterEach(() => {
  cleanup()
})

describe('minimal sidebar workspace session titles', () => {
  it('follows shared priority: host user rename > legacy customLabel > host auto name > tab label', () => {
    const cases: { tab: Tab; note: AgentSessionConversationName | null; expected: string }[] = [
      {
        tab: makeTab({ customLabel: 'Legacy Alias' }),
        note: {
          sessionId: 'sess-1',
          conversationName: 'Host Rename',
          conversationNameSource: 'user'
        },
        expected: 'Host Rename'
      },
      {
        tab: makeTab({ customLabel: 'Legacy Alias' }),
        note: { sessionId: 'sess-1', conversationName: 'Auto Name' },
        expected: 'Legacy Alias'
      },
      {
        tab: makeTab(),
        note: { sessionId: 'sess-1', conversationName: 'Auto Name' },
        expected: 'Auto Name'
      },
      { tab: makeTab(), note: null, expected: 'Chat' },
      { tab: makeTab({ label: '' }), note: null, expected: 'New chat' }
    ]
    for (const { tab, note, expected } of cases) {
      setNaming(note)
      const snapshots = readWorkspaceOpenSessions(makeState(tab), 'wt-1', 'local', 'New chat', 1000)
      expect(snapshots[0]?.title).toBe(expected)
    }
  })

  it('re-renders on a naming-feed push with no AppStore change, and releases on unmount', () => {
    const tab = makeTab()
    setNaming({ sessionId: 'sess-1', conversationName: 'First Name' })
    const saved = useAppStore.getState().unifiedTabsByWorktree
    useAppStore.setState({ unifiedTabsByWorktree: { 'wt-1': [tab] } })
    try {
      const refs: { id: string; hostId: ExecutionHostId }[] = [
        { id: 'wt-1', hostId: 'local' },
        { id: 'wt-1', hostId: 'local' }
      ]
      const { result, unmount } = renderHook(() =>
        useMinimalSidebarWorkspaceSessions(refs, 'New chat')
      )
      const firstTitle = () => result.current.get('local|wt-1')?.[0]?.title
      expect(firstTitle()).toBe('First Name')
      expect(localFeed().activateCount).toBe(1)
      expect(localFeed().releaseCount).toBe(0)
      expect(localFeed().listeners.size).toBe(1)

      setNaming({
        sessionId: 'sess-1',
        conversationName: 'Pushed Name',
        conversationNameSource: 'user'
      })
      act(() => localFeed().emit())
      expect(firstTitle()).toBe('Pushed Name')
      expect(localFeed().releaseCount).toBe(0)
      expect(localFeed().listeners.size).toBe(1)

      act(() => localFeed().emit())
      expect(localFeed().activateCount).toBe(1)
      expect(localFeed().releaseCount).toBe(0)
      expect(localFeed().listeners.size).toBe(1)
      unmount()
      expect(localFeed().listeners.size).toBe(0)
      expect(localFeed().releaseCount).toBe(1)
      expect(localFeed().releaseCount).toBe(localFeed().activateCount)
    } finally {
      useAppStore.setState({ unifiedTabsByWorktree: saved })
    }
  })

  it('removing one host releases only that host and keeps the remaining feed subscribed', () => {
    const remoteHost: ExecutionHostId = 'runtime:paired-remote'
    const localTab = makeTab({ id: 'tab-local', entityId: 'sess-local' })
    const remoteTab = makeTab({
      id: 'tab-remote',
      entityId: 'sess-remote',
      worktreeId: 'wt-remote',
      executionHostId: remoteHost
    })
    const remoteFeed = (): FakeFeed => feedForHost(remoteHost)
    setNaming({ sessionId: 'sess-local', conversationName: 'Local Name' })
    setNamingFor(remoteFeed(), { sessionId: 'sess-remote', conversationName: 'Remote Name' })
    const saved = useAppStore.getState().unifiedTabsByWorktree
    useAppStore.setState({
      unifiedTabsByWorktree: { 'wt-1': [localTab], 'wt-remote': [remoteTab] }
    })
    try {
      const refs: { id: string; hostId: ExecutionHostId }[] = [
        { id: 'wt-1', hostId: 'local' },
        { id: 'wt-remote', hostId: remoteHost }
      ]
      const { result, unmount, rerender } = renderHook(
        (props: { refs: { id: string; hostId: ExecutionHostId }[] }) =>
          useMinimalSidebarWorkspaceSessions(props.refs, 'New chat'),
        { initialProps: { refs } }
      )
      const remoteTitle = () => result.current.get('runtime:paired-remote|wt-remote')?.[0]?.title
      expect(remoteTitle()).toBe('Remote Name')
      expect(localFeed().activateCount).toBe(1)
      expect(remoteFeed().activateCount).toBe(1)

      // Close the last local chat: the store drops the local host, refs stay put.
      act(() => useAppStore.setState({ unifiedTabsByWorktree: { 'wt-remote': [remoteTab] } }))
      expect(localFeed().releaseCount).toBe(1)
      expect(localFeed().listeners.size).toBe(0)
      expect(remoteFeed().activateCount).toBe(1)
      expect(remoteFeed().releaseCount).toBe(0)
      expect(remoteFeed().listeners.size).toBe(1)

      // A refs-only removal (new array identity) must not churn the retained host either.
      rerender({ refs: [{ id: 'wt-remote', hostId: remoteHost }] })
      expect(remoteFeed().activateCount).toBe(1)
      expect(remoteFeed().releaseCount).toBe(0)

      setNamingFor(remoteFeed(), {
        sessionId: 'sess-remote',
        conversationName: 'Remote Renamed',
        conversationNameSource: 'user'
      })
      act(() => remoteFeed().emit())
      expect(remoteTitle()).toBe('Remote Renamed')
      expect(remoteFeed().releaseCount).toBe(0)
      expect(remoteFeed().listeners.size).toBe(1)

      unmount()
      for (const feed of [localFeed(), remoteFeed()]) {
        expect(feed.activateCount).toBe(feed.releaseCount)
        expect(feed.listeners.size).toBe(0)
      }
      expect(remoteFeed().releaseCount).toBe(1)
    } finally {
      useAppStore.setState({ unifiedTabsByWorktree: saved })
    }
  })

  it('releases all host feeds immediately when refs become empty while still mounted', () => {
    const remoteHost: ExecutionHostId = 'runtime:paired-remote'
    const localTab = makeTab({ id: 'tab-local', entityId: 'sess-local' })
    const remoteTab = makeTab({
      id: 'tab-remote',
      entityId: 'sess-remote',
      worktreeId: 'wt-remote',
      executionHostId: remoteHost
    })
    const remoteFeed = (): FakeFeed => feedForHost(remoteHost)
    setNaming({ sessionId: 'sess-local', conversationName: 'Local Name' })
    setNamingFor(remoteFeed(), { sessionId: 'sess-remote', conversationName: 'Remote Name' })
    const saved = useAppStore.getState().unifiedTabsByWorktree
    useAppStore.setState({
      unifiedTabsByWorktree: { 'wt-1': [localTab], 'wt-remote': [remoteTab] }
    })
    try {
      const initialRefs: { id: string; hostId: ExecutionHostId }[] = [
        { id: 'wt-1', hostId: 'local' },
        { id: 'wt-remote', hostId: remoteHost }
      ]
      const { result, unmount, rerender } = renderHook(
        (props: { refs: { id: string; hostId: ExecutionHostId }[] }) =>
          useMinimalSidebarWorkspaceSessions(props.refs, 'New chat'),
        { initialProps: { refs: initialRefs } }
      )
      expect(result.current.get('local|wt-1')?.[0]?.title).toBe('Local Name')
      expect(result.current.get('runtime:paired-remote|wt-remote')?.[0]?.title).toBe('Remote Name')
      for (const feed of [localFeed(), remoteFeed()]) {
        expect(feed.activateCount).toBe(1)
        expect(feed.releaseCount).toBe(0)
        expect(feed.listeners.size).toBe(1)
      }

      // Transition to empty refs without unmounting: every feed must unsubscribe and release now.
      rerender({ refs: [] })
      expect(result.current.size).toBe(0)
      for (const feed of [localFeed(), remoteFeed()]) {
        expect(feed.listeners.size).toBe(0)
        expect(feed.releaseCount).toBe(1)
        expect(feed.releaseCount).toBe(feed.activateCount)
      }

      // Restoring a ref re-subscribes cleanly and receives subsequent naming pushes.
      rerender({ refs: [{ id: 'wt-remote', hostId: remoteHost }] })
      expect(remoteFeed().activateCount).toBe(2)
      expect(remoteFeed().releaseCount).toBe(1)
      expect(remoteFeed().listeners.size).toBe(1)

      setNamingFor(remoteFeed(), {
        sessionId: 'sess-remote',
        conversationName: 'Remote Restored',
        conversationNameSource: 'user'
      })
      act(() => remoteFeed().emit())
      expect(result.current.get('runtime:paired-remote|wt-remote')?.[0]?.title).toBe(
        'Remote Restored'
      )
      expect(remoteFeed().releaseCount).toBe(1)
      expect(remoteFeed().listeners.size).toBe(1)

      unmount()
      expect(localFeed().activateCount).toBe(1)
      expect(localFeed().releaseCount).toBe(1)
      expect(localFeed().listeners.size).toBe(0)
      expect(remoteFeed().activateCount).toBe(2)
      expect(remoteFeed().releaseCount).toBe(2)
      expect(remoteFeed().listeners.size).toBe(0)
    } finally {
      useAppStore.setState({ unifiedTabsByWorktree: saved })
    }
  })

  it('deduplicates aliased WSL host keys onto one feed and keeps listening when one closes', () => {
    const legacyWslHost: ExecutionHostId = 'runtime:wsl:Ubuntu'
    const canonicalWslHost: ExecutionHostId = 'runtime:wsl%3AUbuntu'
    const wslFeed = (): FakeFeed => feedForHost(canonicalWslHost)
    expect(feedForHost(legacyWslHost)).toBe(wslFeed())

    const legacyTab = makeTab({
      id: 'tab-legacy',
      entityId: 'sess-legacy',
      worktreeId: 'wt-wsl',
      executionHostId: legacyWslHost
    })
    const canonicalTab = makeTab({
      id: 'tab-canonical',
      entityId: 'sess-canonical',
      worktreeId: 'wt-wsl',
      executionHostId: canonicalWslHost
    })
    wslFeed().names.set('sess-legacy', {
      sessionId: 'sess-legacy',
      conversationName: 'Legacy Chat'
    })
    wslFeed().names.set('sess-canonical', {
      sessionId: 'sess-canonical',
      conversationName: 'Canonical Chat'
    })

    const savedTabs = useAppStore.getState().unifiedTabsByWorktree
    const savedWorktrees = useAppStore.getState().worktreesByRepo
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Worktree fixture with the ownership fields isExecutionHostForWorktree reads.
    const wslWorktree = {
      id: 'wt-wsl',
      repoId: 'repo-wsl',
      hostId: legacyWslHost,
      runtimeOwnerEnvironmentId: 'wsl:Ubuntu'
    } as Worktree
    useAppStore.setState({
      worktreesByRepo: { 'repo-wsl': [wslWorktree] },
      unifiedTabsByWorktree: { 'wt-wsl': [legacyTab, canonicalTab] }
    })
    try {
      const refs: { id: string; hostId: ExecutionHostId }[] = [
        { id: 'wt-wsl', hostId: legacyWslHost }
      ]
      const { result, unmount } = renderHook(() =>
        useMinimalSidebarWorkspaceSessions(refs, 'New chat')
      )
      const titles = () => result.current.get(`${legacyWslHost}|wt-wsl`)?.map((tab) => tab.title)
      expect(titles()).toEqual(['Legacy Chat', 'Canonical Chat'])
      expect(wslFeed().activateCount).toBe(1)
      expect(wslFeed().releaseCount).toBe(0)
      expect(wslFeed().listeners.size).toBe(1)

      // Close the legacy-spelling chat; the canonical-spelling chat shares the same feed.
      act(() => useAppStore.setState({ unifiedTabsByWorktree: { 'wt-wsl': [canonicalTab] } }))
      expect(wslFeed().activateCount).toBe(1)
      expect(wslFeed().releaseCount).toBe(0)
      expect(wslFeed().listeners.size).toBe(1)

      wslFeed().names.set('sess-canonical', {
        sessionId: 'sess-canonical',
        conversationName: 'Canonical Renamed',
        conversationNameSource: 'user'
      })
      act(() => wslFeed().emit())
      expect(titles()).toEqual(['Canonical Renamed'])
      expect(wslFeed().activateCount).toBe(1)
      expect(wslFeed().releaseCount).toBe(0)
      expect(wslFeed().listeners.size).toBe(1)

      unmount()
      expect(wslFeed().listeners.size).toBe(0)
      expect(wslFeed().releaseCount).toBe(1)
      expect(wslFeed().releaseCount).toBe(wslFeed().activateCount)
    } finally {
      useAppStore.setState({
        unifiedTabsByWorktree: savedTabs,
        worktreesByRepo: savedWorktrees
      })
    }
  })
})
