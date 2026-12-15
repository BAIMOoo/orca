// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionLineageResult } from './chat-margins-contracts'
import { getChatMarginsCopy } from './chat-margins-i18n'
import {
  formatTreeNodeHoverMeta,
  resetUnsupportedLineageHostsForTest
} from './chat-margins-lineage'

const callRuntimeRpcMock = vi.fn()
const openBotAutomationMock = vi.fn()
const revealWorkerPaneMock = vi.fn()
const emptyWorkersMap = new Map()
const emptyBotTree = { chats: [] }
const fakeFeed = {
  subscribe: () => () => undefined,
  getNamingRevision: () => 0,
  getNamingSnapshot: () => new Map()
}

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => callRuntimeRpcMock(...args)
}))

vi.mock('@/components/bots/bot-automation-open', () => ({
  openBotAutomation: (...args: unknown[]) => openBotAutomationMock(...args)
}))

vi.mock('@/lib/open-orchestration-worker', () => ({
  revealWorkerPane: (...args: unknown[]) => revealWorkerPaneMock(...args)
}))

vi.mock('@/runtime/native-chat/status/structured-agent-session-status-feed', () => ({
  getStructuredAgentSessionStatusFeed: () => fakeFeed
}))

vi.mock('@/lib/orchestration-session-workers', () => ({
  useOrchestrationSessionsWorkers: () => emptyWorkersMap
}))

vi.mock('@/components/bots/use-bot-chat-tree', () => ({
  useBotChatTree: () => emptyBotTree
}))

import {
  CHAT_MARGIN_LINEAGE_POLL_INTERVAL_MS,
  useChatMarginLineage
} from './use-chat-margin-lineage'
import { openChatMarginTreeNode } from './chat-margins-navigation'

const copy = getChatMarginsCopy('zh')
const emptyRoster = new Map()
const localTarget = { kind: 'local' as const }

function makeLineage(
  w1Status: 'working' | 'done',
  w2Status: 'working' | 'done'
): SessionLineageResult {
  return {
    rootId: 'root',
    currentNodeId: 'root',
    clearedFromSessionId: null,
    truncated: false,
    nodes: [
      {
        id: 'root',
        parentId: null,
        kind: 'root',
        sessionId: 'root-sid',
        dispatchId: null,
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: '主聊天',
        meta: '空闲',
        status: 'idle',
        createdAt: 100,
        isCurrent: true
      },
      {
        id: 'w1',
        parentId: 'root',
        kind: 'worker',
        sessionId: 'w1-sid',
        dispatchId: 'd-1',
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: 'W1',
        meta: w1Status,
        status: w1Status,
        createdAt: 200,
        isCurrent: false
      },
      {
        id: 'w2',
        parentId: 'w1',
        kind: 'worker',
        sessionId: 'w2-sid',
        dispatchId: 'd-2',
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: 'W2 孙节点',
        meta: w2Status,
        status: w2Status,
        createdAt: 300,
        isCurrent: false
      }
    ]
  }
}

function LineageProbe({
  sessionId = 'root-sid',
  isVisible = true
}: {
  sessionId?: string
  isVisible?: boolean
}) {
  const { tree } = useChatMarginLineage({
    target: localTarget,
    sessionId,
    worktreeId: 'wt-1',
    bot: null,
    subagentRoster: emptyRoster,
    isVisible,
    currentTitle: '主聊天',
    currentIsWorking: false,
    copy
  })
  const w1 = tree.nodes.find((n) => n.id === 'w1')?.status ?? ''
  const w2 = tree.nodes.find((n) => n.id === 'w2')?.status ?? ''
  return <div data-w1-status={w1} data-w2-status={w2} />
}

describe('use-chat-margin-lineage live grandchild refresh (B17)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    callRuntimeRpcMock.mockReset()
    resetUnsupportedLineageHostsForTest()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('polls sessionLineage while grandchild worker is active and stops once all nodes settle', async () => {
    callRuntimeRpcMock
      .mockResolvedValueOnce(makeLineage('working', 'working'))
      .mockResolvedValueOnce(makeLineage('working', 'done'))
      .mockResolvedValueOnce(makeLineage('done', 'done'))

    const { container } = render(<LineageProbe />)
    const readStatus = (attr: 'w1Status' | 'w2Status'): string | undefined =>
      container.querySelector<HTMLElement>('[data-w1-status]')?.dataset[attr]

    await act(async () => {
      await Promise.resolve()
    })
    expect(callRuntimeRpcMock).toHaveBeenCalledTimes(1)
    expect(readStatus('w2Status')).toBe('working')

    // First poll: W1 still working, grandchild W2 transitions from working -> done!
    await act(async () => {
      vi.advanceTimersByTime(CHAT_MARGIN_LINEAGE_POLL_INTERVAL_MS)
      await Promise.resolve()
    })
    expect(callRuntimeRpcMock).toHaveBeenCalledTimes(2)
    expect(readStatus('w1Status')).toBe('working')
    expect(readStatus('w2Status')).toBe('done')

    // Second poll: W1 finishes too -> entire tree settled.
    await act(async () => {
      vi.advanceTimersByTime(CHAT_MARGIN_LINEAGE_POLL_INTERVAL_MS)
      await Promise.resolve()
    })
    expect(callRuntimeRpcMock).toHaveBeenCalledTimes(3)
    expect(readStatus('w1Status')).toBe('done')
    expect(readStatus('w2Status')).toBe('done')

    // Timer must stop automatically once no active working/needs nodes remain.
    await act(async () => {
      vi.advanceTimersByTime(CHAT_MARGIN_LINEAGE_POLL_INTERVAL_MS * 4)
      await Promise.resolve()
    })
    expect(callRuntimeRpcMock).toHaveBeenCalledTimes(3)
  })

  it('keeps slow 4-15s in-flight lineage replies alive across poll ticks without overlapping requests, and cancels on session switch (B17)', async () => {
    let resolveSlowPoll!: (value: SessionLineageResult) => void
    const slowPollPromise = new Promise<SessionLineageResult>((resolve) => {
      resolveSlowPoll = resolve
    })
    let resolveSwitchedOld!: (value: SessionLineageResult) => void
    const switchedOldPromise = new Promise<SessionLineageResult>((resolve) => {
      resolveSwitchedOld = resolve
    })

    callRuntimeRpcMock
      .mockResolvedValueOnce(makeLineage('working', 'working'))
      .mockReturnValueOnce(slowPollPromise)
      .mockReturnValueOnce(switchedOldPromise)
      .mockResolvedValueOnce(makeLineage('done', 'done'))

    const { container, rerender } = render(<LineageProbe sessionId="root-sid" />)
    const readStatus = (attr: 'w1Status' | 'w2Status'): string | undefined =>
      container.querySelector<HTMLElement>('[data-w1-status]')?.dataset[attr]

    await act(async () => {
      await Promise.resolve()
    })
    expect(callRuntimeRpcMock).toHaveBeenCalledTimes(1)
    expect(readStatus('w2Status')).toBe('working')

    // 4s tick starts slow paired-host RPC (#2).
    await act(async () => {
      vi.advanceTimersByTime(CHAT_MARGIN_LINEAGE_POLL_INTERVAL_MS)
      await Promise.resolve()
    })
    expect(callRuntimeRpcMock).toHaveBeenCalledTimes(2)

    // Subsequent 8s and 12s ticks MUST skip while #2 is still in flight (no cancel, no overlap).
    await act(async () => {
      vi.advanceTimersByTime(CHAT_MARGIN_LINEAGE_POLL_INTERVAL_MS * 2)
      await Promise.resolve()
    })
    expect(callRuntimeRpcMock).toHaveBeenCalledTimes(2)

    // Slow reply finally returns after ~12s (within 15s RPC timeout) with grandchild done!
    await act(async () => {
      resolveSlowPoll(makeLineage('working', 'done'))
      await slowPollPromise
    })
    expect(readStatus('w1Status')).toBe('working')
    expect(readStatus('w2Status')).toBe('done')

    // Next poll (#3) starts cleanly after #2 settled; switching session cancels #3 and fetches #4.
    await act(async () => {
      vi.advanceTimersByTime(CHAT_MARGIN_LINEAGE_POLL_INTERVAL_MS)
      await Promise.resolve()
    })
    expect(callRuntimeRpcMock).toHaveBeenCalledTimes(3)

    rerender(<LineageProbe sessionId="other-sid" />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(callRuntimeRpcMock).toHaveBeenCalledTimes(4)
    expect(readStatus('w1Status')).toBe('done')
    expect(readStatus('w2Status')).toBe('done')

    // Late resolution from the previous session (#3) MUST be ignored.
    await act(async () => {
      resolveSwitchedOld(makeLineage('working', 'working'))
      await switchedOldPromise
    })
    expect(readStatus('w1Status')).toBe('done')
    expect(readStatus('w2Status')).toBe('done')
  })

  it('passes AbortSignal with abortableLocal and aborts prior in-flight transport on A->B->A session switch and unmount (B17)', async () => {
    const calls: {
      sessionId: string
      signal?: AbortSignal
      abortableLocal?: boolean
      settled: boolean
      resolve: (value: SessionLineageResult) => void
    }[] = []

    callRuntimeRpcMock.mockImplementation(
      (
        _target: unknown,
        _method: string,
        params: { sessionId: string },
        options?: { signal?: AbortSignal; abortableLocal?: boolean }
      ) =>
        new Promise<SessionLineageResult>((resolve, reject) => {
          const entry = {
            sessionId: params.sessionId,
            signal: options?.signal,
            abortableLocal: options?.abortableLocal,
            settled: false,
            resolve: (value: SessionLineageResult) => {
              entry.settled = true
              resolve(value)
            }
          }
          options?.signal?.addEventListener(
            'abort',
            () => {
              entry.settled = true
              reject(Object.assign(new Error('Runtime request aborted'), { name: 'AbortError' }))
            },
            { once: true }
          )
          calls.push(entry)
        })
    )

    const { rerender, unmount } = render(<LineageProbe sessionId="sess-a" />)
    expect(calls).toHaveLength(1)
    expect(calls[0]?.signal).toBeInstanceOf(AbortSignal)
    expect(calls[0]?.abortableLocal).toBe(true)
    expect(calls[0]?.signal?.aborted).toBe(false)

    // Initial A reply keeps polling active; 4s tick starts slow A #2.
    await act(async () => {
      calls[0]!.resolve(makeLineage('working', 'working'))
      await Promise.resolve()
    })
    await act(async () => {
      vi.advanceTimersByTime(CHAT_MARGIN_LINEAGE_POLL_INTERVAL_MS)
      await Promise.resolve()
    })
    expect(calls).toHaveLength(2)
    expect(calls[1]?.sessionId).toBe('sess-a')
    expect(calls[1]?.signal?.aborted).toBe(false)

    // Poll tick while A #2 is slow skips without aborting A #2.
    await act(async () => {
      vi.advanceTimersByTime(CHAT_MARGIN_LINEAGE_POLL_INTERVAL_MS)
      await Promise.resolve()
    })
    expect(calls).toHaveLength(2)
    expect(calls[1]?.signal?.aborted).toBe(false)

    // Switch A -> B: old A #2 MUST be aborted immediately; only B #3 is live.
    rerender(<LineageProbe sessionId="sess-b" />)
    expect(calls[1]?.signal?.aborted).toBe(true)
    expect(calls).toHaveLength(3)
    expect(calls[2]?.sessionId).toBe('sess-b')
    expect(calls[2]?.signal?.aborted).toBe(false)

    // Switch B -> A: B #3 MUST be aborted immediately; new A #4 starts without overlapping live A RPCs.
    rerender(<LineageProbe sessionId="sess-a" />)
    expect(calls[2]?.signal?.aborted).toBe(true)
    expect(calls).toHaveLength(4)
    expect(calls[3]?.sessionId).toBe('sess-a')
    expect(calls[3]?.signal?.aborted).toBe(false)
    expect(calls.filter((call) => !call.settled && call.signal?.aborted === false)).toHaveLength(1)

    // Unmount aborts active A #4 immediately.
    unmount()
    expect(calls[3]?.signal?.aborted).toBe(true)
    expect(calls.filter((call) => !call.settled)).toHaveLength(0)
  })

  it('opens fallback automation run and handed-over pane nodes via preserved metadata (B14)', () => {
    openBotAutomationMock.mockReset()
    revealWorkerPaneMock.mockReset()

    const autoOutcome = openChatMarginTreeNode({
      node: {
        id: 'worker:bot-auto-run',
        parentId: 'session:root',
        kind: 'worker',
        sessionId: null,
        dispatchId: null,
        botItemId: null,
        workspaceId: null,
        environmentId: 'runtime:env-1',
        automationRun: { automationId: 'auto-1', runId: 'run-99', hostId: 'runtime:env-1' },
        label: '定时巡检',
        meta: '',
        status: 'working',
        createdAt: 100,
        isCurrent: false
      },
      currentWorktreeId: 'wt-1',
      target: localTarget,
      paneKey: 'chat:root'
    })
    expect(autoOutcome).toBe('opened-automation-run')
    expect(openBotAutomationMock).toHaveBeenCalledWith('runtime:env-1', 'auto-1', 'run-99')

    const paneOutcome = openChatMarginTreeNode({
      node: {
        id: 'worker:bot-handed-pane',
        parentId: 'session:root',
        kind: 'worker',
        sessionId: null,
        dispatchId: null,
        botItemId: null,
        workspaceId: 'wt-handed',
        environmentId: 'env-2',
        paneKey: 'tab-9:leaf-3',
        label: '交接终端 Worker',
        meta: '',
        status: 'working',
        createdAt: 100,
        isCurrent: false
      },
      currentWorktreeId: 'wt-1',
      target: localTarget,
      paneKey: 'chat:root'
    })
    expect(paneOutcome).toBe('opened-pane')
    expect(revealWorkerPaneMock).toHaveBeenCalledWith('wt-handed', 'tab-9:leaf-3', 'runtime:env-2')
  })

  it('overlays live working status onto current non-dispatch fork after normal RPC success and formats hover meta without duplication (Wave2 B5)', async () => {
    const forkLineage: SessionLineageResult = {
      rootId: 'root-sid',
      currentNodeId: 'fork-sid',
      clearedFromSessionId: null,
      truncated: false,
      nodes: [
        {
          id: 'root-sid',
          parentId: null,
          kind: 'root',
          sessionId: 'root-sid',
          dispatchId: null,
          botItemId: null,
          workspaceId: 'wt-1',
          environmentId: null,
          label: '主聊天',
          meta: 'claude',
          status: 'idle',
          createdAt: 100,
          isCurrent: false
        },
        {
          id: 'fork-sid',
          parentId: 'root-sid',
          kind: 'fork',
          sessionId: 'fork-sid',
          dispatchId: null,
          botItemId: null,
          workspaceId: 'wt-1',
          environmentId: null,
          label: '普通 Fork 会话',
          meta: 'claude',
          status: 'idle',
          createdAt: 200,
          isCurrent: true
        }
      ]
    }
    callRuntimeRpcMock.mockResolvedValue(forkLineage)

    function WorkingForkProbe({ isWorking }: { isWorking: boolean }) {
      const { tree, degraded } = useChatMarginLineage({
        target: localTarget,
        sessionId: 'fork-sid',
        worktreeId: 'wt-1',
        bot: null,
        subagentRoster: emptyRoster,
        isVisible: true,
        currentTitle: '普通 Fork 会话',
        currentIsWorking: isWorking,
        copy
      })
      const current = tree.nodes.find((n) => n.id === 'fork-sid')
      return (
        <div
          data-degraded={String(degraded)}
          data-current-status={current?.status ?? ''}
          data-hover-meta={current ? formatTreeNodeHoverMeta(current, copy) : ''}
        />
      )
    }

    const { container, rerender } = render(<WorkingForkProbe isWorking={true} />)
    await act(async () => {
      await Promise.resolve()
    })

    const el = container.querySelector<HTMLElement>('[data-current-status]')!
    expect(el.dataset.degraded).toBe('false')
    expect(el.dataset.currentStatus).toBe('working')
    expect(el.dataset.hoverMeta).toBe('进行中 · claude')

    // When live turn finishes, current fork returns immediately to idle without losing provider meta.
    rerender(<WorkingForkProbe isWorking={false} />)
    expect(el.dataset.currentStatus).toBe('idle')
    expect(el.dataset.hoverMeta).toBe('空闲 · claude')

    // Opposite path: hover meta helper never duplicates an already-localized prefix and refreshes stale prefixes.
    expect(
      formatTreeNodeHoverMeta({ kind: 'fork', status: 'working', meta: '进行中 · claude' }, copy)
    ).toBe('进行中 · claude')
    expect(
      formatTreeNodeHoverMeta({ kind: 'fork', status: 'working', meta: '空闲 · claude' }, copy)
    ).toBe('进行中 · claude')
    expect(
      formatTreeNodeHoverMeta(
        { kind: 'fork', status: 'working', meta: 'claude' },
        getChatMarginsCopy('en')
      )
    ).toBe('Working · claude')

    // Opposite path: dispatched worker keeps its authoritative dispatch status even when currentIsWorking is true.
    callRuntimeRpcMock.mockResolvedValueOnce({
      rootId: 'root-sid',
      currentNodeId: 'worker-sid',
      clearedFromSessionId: null,
      truncated: false,
      nodes: [
        {
          id: 'root-sid',
          parentId: null,
          kind: 'root',
          sessionId: 'root-sid',
          dispatchId: null,
          botItemId: null,
          workspaceId: 'wt-1',
          environmentId: null,
          label: '主聊天',
          meta: 'claude',
          status: 'idle',
          createdAt: 100,
          isCurrent: false
        },
        {
          id: 'worker-sid',
          parentId: 'root-sid',
          kind: 'worker',
          sessionId: 'worker-sid',
          dispatchId: 'disp-1',
          botItemId: null,
          workspaceId: 'wt-1',
          environmentId: null,
          label: '已派单 Worker',
          meta: 'codex',
          status: 'done',
          createdAt: 200,
          isCurrent: true
        }
      ]
    })

    function DispatchedWorkerProbe() {
      const { tree } = useChatMarginLineage({
        target: localTarget,
        sessionId: 'worker-sid',
        worktreeId: 'wt-1',
        bot: null,
        subagentRoster: emptyRoster,
        isVisible: true,
        currentTitle: '已派单 Worker',
        currentIsWorking: true,
        copy
      })
      const worker = tree.nodes.find((n) => n.id === 'worker-sid')
      return <div data-worker-status={worker?.status ?? ''} />
    }

    const dispatched = render(<DispatchedWorkerProbe />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(
      dispatched.container.querySelector<HTMLElement>('[data-worker-status]')?.dataset.workerStatus
    ).toBe('done')
  })
})
