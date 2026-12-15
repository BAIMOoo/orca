// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import type { AgentSessionConversationName } from '../../../../shared/agent-session/agent-session-wire'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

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

function localFeed(): FakeFeed {
  const target = structuredAgentSessionTargetForHost('local')
  if (!target) {
    throw new Error('local target not resolved')
  }
  getStructuredAgentSessionStatusFeed(target)
  const feed = fakeFeeds.get(structuredAgentSessionStatusFeedKey(target))
  if (!feed) {
    throw new Error('local fake feed not created')
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fake feed created by the mock factory above.
  return feed as unknown as FakeFeed
}

function setNaming(note: AgentSessionConversationName | null): void {
  localFeed().names.clear()
  if (note) {
    localFeed().names.set(note.sessionId, note)
  }
}

beforeEach(() => {
  fakeFeeds.clear()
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
      const firstTitle = () =>
        result.current.get('local\0wt-1')?.[0]?.title ?? [...result.current.values()][0]?.[0]?.title
      expect(firstTitle()).toBe('First Name')
      expect(localFeed().activateCount).toBeGreaterThan(0)
      expect(localFeed().listeners.size).toBe(1)

      setNaming({
        sessionId: 'sess-1',
        conversationName: 'Pushed Name',
        conversationNameSource: 'user'
      })
      act(() => localFeed().emit())
      expect(firstTitle()).toBe('Pushed Name')

      const releasesBefore = localFeed().releaseCount
      unmount()
      expect(localFeed().listeners.size).toBe(0)
      expect(localFeed().releaseCount).toBeGreaterThan(releasesBefore)
    } finally {
      useAppStore.setState({ unifiedTabsByWorktree: saved })
    }
  })
})
