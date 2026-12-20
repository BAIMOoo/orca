// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import { useAppStore } from '@/store/index'
import { makeStructuredChatTab } from '@/store/slices/tabs/tab-group.test-fixture'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'

import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'

import type { Repo } from '../../../../shared/repository/repo-types'

import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { WorktreeStatus } from '../../../../shared/worktree/row-display/worktree-status-rollup'
import type { Worktree } from '../../../../shared/worktree/types'
import { buildBotViewGroups } from './minimal-sidebar-bot-groups'
import { sumBotGroupStatusCounts } from './minimal-sidebar-bot-subscriptions-plan'
import {
  buildBotSummaries,
  buildHostScopedBotPreviewFacts,
  createBotWorktreeFailedAtSelector
} from './minimal-sidebar-bot-summaries'
import {
  buildDeviceDescriptors,
  buildDevicePills,
  buildMinimalSidebarRepoIndex
} from './minimal-sidebar-devices'
import {
  buildSettledBotChatMetaEntry,
  flushMinimalSidebarPrefsPersist,
  readMinimalSidebarPrefs,
  recordMinimalSidebarSettledBotChats,
  resetMinimalSidebarPrefsForTest,
  settleMinimalSidebarRow
} from './minimal-sidebar-prefs'

import { assembleBotConversationRows } from './minimal-sidebar-rows'

import { createMinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'

function makeBot(id: string, hostId: ExecutionHostId = 'local'): Bot {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Bot fixture.
  return {
    id,
    name: `Bot ${id}`,
    hostId,
    folderWorkspaceId: `home-${id}`,
    agent: 'codex',
    createdAt: 100
  } as unknown as Bot
}

function makeFolder(
  id: string,
  name: string,
  folderPath: string,
  extra: Partial<FolderWorkspace> = {}
): FolderWorkspace {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal FolderWorkspace fixture.
  return {
    id,
    name,
    folderPath,
    comment: '',
    isUnread: false,
    isPinned: false,
    isArchived: false,
    lastActivityAt: 100,
    createdAt: 100,
    updatedAt: 100,
    ...extra
  } as unknown as FolderWorkspace
}

function makeRepo(id: string, name: string, path: string, hostId: ExecutionHostId = 'local'): Repo {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Repo fixture.
  return {
    id,
    displayName: name,
    path,
    executionHostId: hostId === 'local' ? undefined : hostId,
    addedAt: 100
  } as unknown as Repo
}

function makeWorktree(
  id: string,
  repoId: string,
  path: string,
  extra: Partial<Worktree> = {}
): Worktree {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Worktree fixture.
  return {
    id,
    repoId,
    path,
    branch: 'main',
    displayName: 'main',
    comment: '',
    isMainWorktree: true,
    isArchived: false,
    lastActivityAt: 100,
    ...extra
  } as unknown as Worktree
}
function resetStore(): void {
  useAppStore.setState({
    repos: [],
    worktreesByRepo: {},
    folderWorkspaces: [],
    projectGroups: [],
    runtimeEnvironments: [],
    unifiedTabsByWorktree: {},
    tabsByWorktree: {},
    hydrationSucceeded: false
  })
}
describe('minimal-sidebar folded Bot failure', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
    resetStore()
    vi.stubGlobal('api', { gh: { enqueuePRRefresh: async () => {} } })
  })

  afterEach(async () => {
    await Promise.resolve()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
    resetStore()
  })
  it('B17: settling a failed Bot Topic keeps Bot dot, group, device pill, and header failed=0 after folding and cold reload, and restores red on newer failure', () => {
    const bot = makeBot('cto', 'local')
    const botKey = botRefKey(bot)
    const home = makeFolder('home-cto', 'CTO', '/work/cto', { lastActivityAt: 500 })
    const worker1 = makeWorktree('repo::worker-1', 'repo-1', '/work/w1', { lastActivityAt: 500 })
    const repoIndex = buildMinimalSidebarRepoIndex([makeRepo('repo-1', 'Repo 1', '/work/repo-1')])
    const labels = {
      localDevice: 'Local',
      homeChat: 'Home chat',
      untitledChat: 'New chat',
      botHomeSummary: 'Bot home'
    }
    const activeSelection = {
      activeWorktreeId: null,
      activeWorkspaceExecutionHostId: null,
      selectedTabId: null,
      activeSessionId: null,
      activeSessionWorkspaceId: null,
      activeSessionHostId: null
    }
    const failedTopicChat: BotChatTreeChat = {
      chatId: 'topic-fail',
      title: 'Failed Topic',
      origin: 'side',
      live: 'idle',
      lastActiveAt: 500,
      unread: false,
      closed: false,
      running: [
        {
          key: 'w1',
          title: 'Worker 1',
          state: 'failed',
          startedAt: 400,
          settledAt: 500,
          worktreeId: worker1.id
        }
      ],
      runningTotal: 1,
      finished: [],
      finishedTotal: 0,
      failedTotal: 1
    }

    const projectAll = (input: {
      readonly workers: readonly Worktree[]
      readonly statusMap: ReadonlyMap<string, WorktreeStatus>
      readonly liveSnap: ReturnType<
        ReturnType<typeof createMinimalSidebarLiveBotCache>['getSnapshot']
      >
      readonly failedAtByWorktreeIdentity?: ReadonlyMap<string, number>
    }) => {
      const prefs = readMinimalSidebarPrefs()
      const settlement = { unsettledRows: prefs.unsettledRows, settledRows: prefs.settledRows }
      const previewByBotKey = buildHostScopedBotPreviewFacts({
        pairs: [{ bot, home }],
        statusWorkersByHome: [input.workers],
        statusByWorktreeIdentity: input.statusMap,
        repoIndex,
        failedAtByWorktreeIdentity: input.failedAtByWorktreeIdentity
      })
      const summaries = buildBotSummaries({
        orderedBots: [bot],
        botMetaSnapshot: '0:0:0',
        previewByBotKey,
        activeSelection,
        hostLabels: new Map(),
        localDeviceLabel: 'Local',
        offlineHostIds: new Set(),
        homeByBotKey: new Map([[botKey, home]]),
        ...(input.failedAtByWorktreeIdentity ? { siblingChatHomeKeys: new Set([botKey]) } : {}),
        now: 1_500
      })
      const botRows = assembleBotConversationRows({
        bots: summaries,
        homeByBotKey: new Map([[botKey, home]]),
        itemsByBotKey: new Map(),
        liveItemBotKeys: new Set(),
        botSeenCursorByBotKey: new Map(),
        botItemActivityMarks: {},
        chatsByBotKey: input.liveSnap.chatsByBotKey,
        liveChatBotKeys: input.liveSnap.liveChatBotKeys,
        active: activeSelection,
        labels,
        now: 1_500
      })
      const botView = buildBotViewGroups(summaries, botRows, {
        activeDevice: 'all',
        query: '',
        now: 1_500,
        settlement,
        persistedSettledBotChats: prefs.settledBotChats,
        freshChatBotKeys: input.liveSnap.freshChatBotKeys
      })
      const { visible } = buildDeviceDescriptors({
        environments: [],
        sshTargetLabels: new Map(),
        bots: summaries,
        worktrees: input.workers,
        repoIndex,
        hostLabels: new Map(),
        offlineHostIds: new Set(),
        localDeviceLabel: 'Local'
      })
      const pills = buildDevicePills(visible, [], 'All', 'All devices', settlement, botView.groups)
      const localPill = pills.find((p) => p.id === 'local')!
      const headerCounts = sumBotGroupStatusCounts(botView.groups)
      return { botRows, botView, group: botView.groups[0]!, localPill, headerCounts }
    }

    const liveCache = createMinimalSidebarLiveBotCache()
    liveCache.setChats(botKey, [failedTopicChat], true)
    const worker1Id = composeWorktreeHostIdentity('local', worker1.id)
    const statusFail1 = new Map<string, WorktreeStatus>([[worker1Id, 'failed']])

    const EMPTY_CACHE = createMinimalSidebarLiveBotCache().getSnapshot()
    const folded = projectAll({ workers: [worker1], statusMap: statusFail1, liveSnap: EMPTY_CACHE })
    expect(folded.group.dotStatus).toBe('failed')
    expect(folded.localPill).toMatchObject({ dotTone: 'red', counts: { failed: 1 } })

    // 1. Before settle (expanded): failed=1 everywhere.
    const before = projectAll({
      workers: [worker1],
      statusMap: statusFail1,
      liveSnap: liveCache.getSnapshot()
    })
    expect(before.botView.settledTopicChats).toHaveLength(0)
    expect(before.group.dotStatus).toBe('failed')
    expect(before.group.counts.failed).toBe(1)
    expect(before.localPill.counts.failed).toBe(1)
    expect(before.headerCounts.failed).toBe(1)

    // 2. Explicit settle while expanded: failed=0 everywhere.
    const topicRow = before.botRows.find((r) => r.id === `chat:${botKey}:topic-fail`)!
    expect(topicRow.status).toBe('failed')
    settleMinimalSidebarRow(topicRow.id, 1_000, new Set([topicRow.id]))
    const metaEntry = buildSettledBotChatMetaEntry(topicRow, 1_000)!
    recordMinimalSidebarSettledBotChats([metaEntry])

    const settledExpanded = projectAll({
      workers: [worker1],
      statusMap: statusFail1,
      liveSnap: liveCache.getSnapshot()
    })
    expect(settledExpanded.botView.settledTopicChats).toHaveLength(1)
    expect(settledExpanded.group.dotStatus).toBe('idle')
    expect(settledExpanded.group.counts.failed).toBe(0)
    expect(settledExpanded.localPill.counts.failed).toBe(0)
    expect(settledExpanded.headerCounts.failed).toBe(0)

    // 3. Only fold Bot (no new activity): failed MUST remain 0 across Bot dot, group, device pill, and header!
    liveCache.markChatsFolded(botKey)
    const settledFolded = projectAll({
      workers: [worker1],
      statusMap: statusFail1,
      liveSnap: liveCache.getSnapshot()
    })
    expect(settledFolded.botView.settledTopicChats).toHaveLength(1)
    expect(settledFolded.group.dotStatus).toBe('idle')
    expect(settledFolded.group.counts.failed).toBe(0)
    expect(settledFolded.localPill.counts.failed).toBe(0)
    expect(settledFolded.headerCounts.failed).toBe(0)

    // 4. Cold reload while still folded (empty liveCache, prefs re-decoded from localStorage): still 0 everywhere!
    flushMinimalSidebarPrefsPersist()
    resetMinimalSidebarPrefsForTest()
    const emptyCache = createMinimalSidebarLiveBotCache()
    const coldFolded = projectAll({
      workers: [worker1],
      statusMap: statusFail1,
      liveSnap: emptyCache.getSnapshot()
    })
    expect(coldFolded.botView.settledTopicChats).toHaveLength(1)
    expect(coldFolded.group.dotStatus).toBe('idle')
    expect(coldFolded.group.counts.failed).toBe(0)
    expect(coldFolded.localPill.counts.failed).toBe(0)
    expect(coldFolded.headerCounts.failed).toBe(0)

    // 5a. Newer failure on the same worker (lastActivityAt > settledAt) restores red!
    const worker1Refailed = makeWorktree('repo::worker-1', 'repo-1', '/work/w1', {
      lastActivityAt: 2_000
    })
    const refailed = projectAll({
      workers: [worker1Refailed],
      statusMap: statusFail1,
      liveSnap: liveCache.getSnapshot()
    })
    expect(refailed.group.dotStatus).toBe('failed')
    expect(refailed.group.counts.failed).toBe(1)
    expect(refailed.localPill.counts.failed).toBe(1)
    expect(refailed.headerCounts.failed).toBe(1)

    // 5b. Different worker fails after settledAt (even if worker1 was removed) restores red!
    const worker2 = makeWorktree('repo::worker-2', 'repo-1', '/work/w2', { lastActivityAt: 2_000 })
    const statusFail2 = new Map<string, WorktreeStatus>([
      [composeWorktreeHostIdentity('local', worker2.id), 'failed']
    ])
    const newWorkerFailed = projectAll({
      workers: [worker2],
      statusMap: statusFail2,
      liveSnap: liveCache.getSnapshot()
    })
    expect(newWorkerFailed.group.dotStatus).toBe('failed')
    expect(newWorkerFailed.group.counts.failed).toBe(1)
    expect(newWorkerFailed.localPill.counts.failed).toBe(1)
    expect(newWorkerFailed.headerCounts.failed).toBe(1)

    // 6. R5 folded retry with stale lastActivityAt=500: pane stateStartedAt>settledAt restores red (Home root & bound worker).
    const nowSpy = vi.spyOn(Date, 'now')
    const metaOpts = { structuredHostOwned: true, terminalResumeEligible: false } as const
    const { setAgentStatus, removeAgentStatus } = useAppStore.getState()
    useAppStore.setState({
      repos: [makeRepo('repo-1', 'Repo 1', '/work/repo-1')],
      worktreesByRepo: { 'repo-1': [worker1] },
      folderWorkspaces: [{ ...home, isUnread: true }]
    })
    for (const [withWorker, wtId, entityId, tabId] of [
      [false, 'folder:home-cto', 'topic-root-retry', 't-root'],
      [true, worker1.id, 'sess-w1-retry', 't-w1']
    ] as const) {
      window.localStorage.clear()
      resetMinimalSidebarPrefsForTest()
      const wtKey = composeWorktreeHostIdentity('local', wtId)
      const paneKey = chatPaneKey(entityId)
      const tab = makeStructuredChatTab({ id: tabId, worktreeId: wtId, entityId })
      useAppStore.setState({ unifiedTabsByWorktree: { [wtId]: [tab] } })
      settleMinimalSidebarRow(topicRow.id, 1_000, new Set([topicRow.id]))
      const meta = { ...metaEntry[1], settledFailedWorkerIds: withWorker ? [wtKey] : undefined }
      recordMinimalSidebarSettledBotChats([[topicRow.id, meta]])
      const selectFailedAt = createBotWorktreeFailedAtSelector([{ id: wtId, hostId: 'local' }])
      const setPane = (at: number, state: 'working' | 'done') => {
        nowSpy.mockReturnValue(at)
        const outcome = state === 'done' ? { outcome: 'failure' as const } : {}
        const mainAgent = { state, stateStartedAt: at, ...outcome }
        const payload = { state, agentType: 'codex' as const, prompt: 'retry', mainAgent }
        const timing = { updatedAt: at, stateStartedAt: at }
        setAgentStatus(paneKey, payload, 'Chat', timing, { tabId, worktreeId: wtId }, metaOpts)
      }
      const snap = () => {
        const res = projectAll({
          workers: withWorker ? [worker1] : [],
          statusMap: new Map([[wtKey, 'failed']]),
          liveSnap: emptyCache.getSnapshot(),
          failedAtByWorktreeIdentity: selectFailedAt(useAppStore.getState())
        })
        const { group: g, localPill: p, headerCounts: h } = res
        return [g.dotStatus, g.counts.failed, p.counts.failed, h.failed]
      }
      setPane(500, 'done')
      expect(snap()).toEqual(['idle', 0, 0, 0])
      setPane(2_000, 'working')
      setPane(3_000, 'done')
      expect(snap()).toEqual(['failed', 1, 1, 1])
      removeAgentStatus(paneKey)
    }
  })
})
