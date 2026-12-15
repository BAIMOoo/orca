import { afterEach, describe, expect, it, vi } from 'vitest'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import type { AgentSessionConversationNames } from '../../../../shared/agent-session/conversation-naming/agent-session-conversation-names'
import type { StructuredAgentSubagentRoster } from '../../../../shared/agent-session/view/structured-agent-session-subagent-roster'
import type { OrchestrationSessionWorker } from '../../../../shared/orchestration-session-workers'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { getChatMarginsCopy } from './chat-margins-i18n'
import {
  buildClientFallbackLineage,
  fetchSessionLineageWithFallback,
  mergeSubagentRosterIntoLineage,
  resetUnsupportedLineageHostsForTest,
  type SessionLineageRpcCaller
} from './chat-margins-lineage'
import { isChatMarginTreeNodeNavigable } from './chat-margins-navigation'
import { SESSION_LINEAGE_RPC_METHOD, type SessionLineageResult } from './chat-margins-contracts'

const copy = getChatMarginsCopy('zh')

describe('chat-margins-lineage', () => {
  afterEach(() => {
    resetUnsupportedLineageHostsForTest()
  })

  it('degrades gracefully to client-only tree when sessionLineage RPC is missing', async () => {
    const target = { kind: 'environment' as const, environmentId: 'env-legacy-1' }
    const callRpc = vi.fn<SessionLineageRpcCaller>().mockRejectedValue(
      new RuntimeRpcCallError(
        {
          id: 'req-1',
          ok: false,
          error: {
            code: 'method_not_found',
            message: 'Unknown method orchestration.sessionLineage'
          }
        },
        target
      )
    )

    const namingSnapshot: AgentSessionConversationNames = new Map([
      ['root-chat', { sessionId: 'root-chat', conversationName: '主聊天', forkedFrom: null }],
      [
        'fork-mid',
        {
          sessionId: 'fork-mid',
          conversationName: '留白调研分支',
          forkedFrom: { sessionId: 'root-chat' }
        }
      ],
      [
        'fork-leaf',
        {
          sessionId: 'fork-leaf',
          conversationName: '布局方案对比',
          forkedFrom: { sessionId: 'fork-mid' }
        }
      ]
    ])

    const workers: OrchestrationSessionWorker[] = [
      {
        dispatchId: 'disp-1',
        taskId: 'task-1',
        runId: 'run-1',
        title: '后台通道核查',
        agent: 'codex',
        state: 'working',
        liveness: 'live',
        host: 'local',
        worktreeId: 'wt-1',
        paneKey: null,
        chatSessionId: 'worker-chat-1',
        startedAt: 1000,
        settledAt: null
      }
    ]

    const rootWorkers: OrchestrationSessionWorker[] = [
      {
        dispatchId: 'disp-bot-1',
        taskId: 'task-bot-1',
        runId: 'run-bot-1',
        title: 'v3.2 收尾',
        agent: 'claude',
        state: 'completed',
        liveness: 'exited',
        host: 'local',
        worktreeId: 'wt-1',
        paneKey: null,
        chatSessionId: null,
        startedAt: 500,
        settledAt: 900
      }
    ]

    const botChats: BotChatTreeChat[] = [
      {
        chatId: 'root-chat',
        title: '主聊天',
        origin: 'home',
        live: 'idle',
        lastActiveAt: 2000,
        unread: false,
        closed: false,
        running: [],
        runningTotal: 0,
        finished: [
          {
            key: 'bot-w-1',
            dispatchId: 'disp-bot-1',
            title: 'v3.2 收尾',
            state: 'done',
            startedAt: 500,
            settledAt: 900,
            agent: 'claude'
          },
          {
            key: 'bot-w-unverified',
            dispatchId: 'disp-bot-unverified',
            title: '未证实深层 Worker',
            state: 'done',
            startedAt: 600,
            settledAt: 950,
            agent: 'codex'
          }
        ],
        finishedTotal: 2,
        failedTotal: 0
      }
    ]

    const first = await fetchSessionLineageWithFallback({
      target,
      sessionId: 'fork-mid',
      worktreeId: 'wt-1',
      currentTitle: '留白调研分支',
      currentIsWorking: true,
      namingSnapshot,
      workers,
      workersBySession: new Map([
        ['root-chat', rootWorkers],
        ['fork-mid', workers]
      ]),
      botChats,
      copy,
      callRpc
    })

    expect(callRpc).toHaveBeenCalledTimes(1)
    expect(callRpc).toHaveBeenCalledWith(
      target,
      SESSION_LINEAGE_RPC_METHOD,
      { sessionId: 'fork-mid' },
      { suppressFeatureInteraction: true, background: true }
    )
    expect(first.degraded).toBe(true)
    expect(first.result.rootId).toBe('session:root-chat')
    expect(first.result.currentNodeId).toBe('session:fork-mid')

    const roster: StructuredAgentSubagentRoster = new Map([
      [
        'sub-1',
        {
          entry: {
            id: 'sub-1',
            label: '核查通道',
            state: 'working',
            agentType: 'research',
            startedAt: 1200
          },
          rosterItemId: 'item-1',
          rosterPosition: { sequence: 1, index: 0 },
          rosterRevision: 1
        }
      ]
    ])
    const merged = mergeSubagentRosterIntoLineage(first.result, roster, copy)
    const ids = merged.nodes.map((node) => node.id)
    expect(ids).toContain('session:root-chat')
    expect(ids).toContain('session:fork-mid')
    expect(ids).toContain('session:fork-leaf')
    expect(ids).toContain('worker:disp-1')
    expect(ids).toContain('worker:disp-bot-1')
    expect(ids).not.toContain('worker:disp-bot-unverified')
    expect(ids).toContain('subagent:sub-1')

    const subNode = merged.nodes.find((node) => node.id === 'subagent:sub-1')
    expect(subNode?.parentId).toBe('session:fork-mid')
    expect(subNode?.status).toBe('working')

    // Host is now cached as unsupported; second fetch skips the missing RPC without throwing.
    const second = await fetchSessionLineageWithFallback({
      target,
      sessionId: 'fork-mid',
      worktreeId: 'wt-1',
      currentTitle: '留白调研分支',
      currentIsWorking: false,
      namingSnapshot,
      workers,
      copy,
      callRpc
    })
    expect(second.degraded).toBe(true)
    expect(callRpc).toHaveBeenCalledTimes(1)
  })

  it('uses authoritative sessionLineage RPC result and attaches subagents under current node', async () => {
    const target = { kind: 'local' as const }
    const rpcResult: SessionLineageResult = {
      rootId: 'root',
      currentNodeId: 'worker-a',
      clearedFromSessionId: 'old-session-0',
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
          meta: '根会话',
          status: 'idle',
          createdAt: 100,
          isCurrent: false
        },
        {
          id: 'worker-a',
          parentId: 'root',
          kind: 'worker',
          sessionId: 'worker-a-sid',
          dispatchId: 'disp-a',
          botItemId: null,
          workspaceId: 'wt-1',
          environmentId: null,
          label: '1B UI 实现',
          meta: '进行中',
          status: 'working',
          createdAt: 200,
          isCurrent: true
        }
      ]
    }
    const callRpc = vi.fn<SessionLineageRpcCaller>().mockResolvedValue(rpcResult)

    const fetched = await fetchSessionLineageWithFallback({
      target,
      sessionId: 'worker-a-sid',
      worktreeId: 'wt-1',
      currentTitle: null,
      currentIsWorking: true,
      namingSnapshot: new Map(),
      workers: [],
      copy,
      callRpc
    })

    expect(fetched.degraded).toBe(false)
    expect(fetched.result.clearedFromSessionId).toBe('old-session-0')
    expect(fetched.result.nodes).toHaveLength(2)
  })

  it('prioritizes sessionWorkers over flattened bots.chatTree, never mislabels grandchildren as direct, and preserves run/pane metadata (B14)', () => {
    const w1: OrchestrationSessionWorker = {
      dispatchId: 'disp-w1',
      taskId: 'task-w1',
      runId: 'run-w1',
      title: '直属 Worker W1',
      agent: 'codex',
      state: 'working',
      liveness: 'live',
      host: 'local',
      worktreeId: 'wt-1',
      paneKey: 'tab-w1:leaf-1',
      chatSessionId: 's-w1',
      startedAt: 1000,
      settledAt: null
    }
    const w2: OrchestrationSessionWorker = {
      dispatchId: 'disp-w2',
      taskId: 'task-w2',
      runId: 'run-w2',
      title: '孙 Worker W2',
      agent: 'claude',
      state: 'working',
      liveness: 'live',
      host: 'local',
      worktreeId: 'wt-1',
      paneKey: null,
      chatSessionId: 's-w2',
      startedAt: 1500,
      settledAt: null
    }
    const botChats: BotChatTreeChat[] = [
      {
        chatId: 'root-bot',
        title: 'Bot 主会话',
        origin: 'home',
        live: 'replying',
        lastActiveAt: 2000,
        unread: false,
        closed: false,
        running: [
          {
            key: 'bot-w1',
            dispatchId: 'disp-w1',
            title: '直属 Worker W1',
            state: 'running',
            startedAt: 1000,
            worktreeId: 'wt-1',
            agent: 'codex'
          },
          {
            key: 'bot-w2',
            dispatchId: 'disp-w2',
            title: '孙 Worker W2',
            state: 'running',
            startedAt: 1500,
            worktreeId: 'wt-1',
            agent: 'claude'
          },
          {
            key: 'bot-auto-run',
            title: '定时巡检任务',
            state: 'running',
            startedAt: 1600,
            hostId: 'runtime:env-1',
            run: { automationId: 'auto-1', runId: 'run-99' }
          },
          {
            key: 'bot-handed-pane',
            title: '交接终端 Worker',
            state: 'running',
            startedAt: 1700,
            worktreeId: 'wt-handed',
            paneKey: 'tab-9:leaf-3',
            note: 'handed-over'
          }
        ],
        runningTotal: 4,
        finished: [],
        finishedTotal: 0,
        failedTotal: 0
      }
    ]

    // Case 1: Only Root's direct sessionWorkers ([w1]) are known — flattened grandchild w2 must NOT be mislabeled as Root's direct child.
    const rootOnly = buildClientFallbackLineage({
      sessionId: 'root-bot',
      worktreeId: 'wt-1',
      environmentId: null,
      currentTitle: 'Bot 主会话',
      currentIsWorking: false,
      namingSnapshot: new Map(),
      workers: [w1],
      botChats,
      copy
    })
    const w1Node = rootOnly.nodes.find((n) => n.id === 'worker:disp-w1')
    expect(w1Node?.parentId).toBe('session:root-bot')
    expect(w1Node?.sessionId).toBe('s-w1')
    expect(w1Node?.paneKey).toBe('tab-w1:leaf-1')
    expect(rootOnly.nodes.find((n) => n.id === 'worker:disp-w2')).toBeUndefined()

    // Non-dispatch automation run & handed-over pane entries preserve navigation metadata.
    const autoNode = rootOnly.nodes.find((n) => n.id === 'worker:bot-auto-run')
    expect(autoNode?.automationRun).toEqual({
      automationId: 'auto-1',
      runId: 'run-99',
      hostId: 'runtime:env-1'
    })
    expect(isChatMarginTreeNodeNavigable(autoNode!)).toBe(true)

    const paneNode = rootOnly.nodes.find((n) => n.id === 'worker:bot-handed-pane')
    expect(paneNode?.paneKey).toBe('tab-9:leaf-3')
    expect(paneNode?.workspaceId).toBe('wt-handed')
    expect(isChatMarginTreeNodeNavigable(paneNode!)).toBe(true)

    // Case 2: Multi-session workersBySession includes W1 -> [W2], placing W2 accurately under W1.
    const multiLevel = buildClientFallbackLineage({
      sessionId: 'root-bot',
      worktreeId: 'wt-1',
      environmentId: null,
      currentTitle: 'Bot 主会话',
      currentIsWorking: false,
      namingSnapshot: new Map(),
      workers: [w1],
      workersBySession: new Map([
        ['root-bot', [w1]],
        ['s-w1', [w2]]
      ]),
      botChats,
      copy
    })
    const w2Node = multiLevel.nodes.find((n) => n.id === 'worker:disp-w2')
    expect(w2Node?.parentId).toBe('worker:disp-w1')
    expect(w2Node?.sessionId).toBe('s-w2')
  })

  it('never fabricates direct root workers from flattened bots.chatTree when sessionWorkers is empty or cold-starting (B14)', () => {
    const namingSnapshot: AgentSessionConversationNames = new Map([
      ['root-bot', { sessionId: 'root-bot', conversationName: 'Bot 主会话', forkedFrom: null }],
      [
        'fork-child',
        {
          sessionId: 'fork-child',
          conversationName: '已证实 Fork',
          forkedFrom: { sessionId: 'root-bot' }
        }
      ]
    ])
    const botChats: BotChatTreeChat[] = [
      {
        chatId: 'root-bot',
        title: 'Bot 主会话',
        origin: 'home',
        live: 'replying',
        lastActiveAt: 2000,
        unread: false,
        closed: false,
        running: [
          {
            key: 'bot-deep-grandchild',
            dispatchId: 'within-other-child',
            title: '深层孙 Worker',
            state: 'running',
            startedAt: 1500,
            worktreeId: 'wt-1',
            agent: 'claude'
          },
          {
            key: 'bot-auto-run',
            title: '根级定时巡检',
            state: 'running',
            startedAt: 1600,
            hostId: 'runtime:env-1',
            run: { automationId: 'auto-1', runId: 'run-99' }
          },
          {
            key: 'bot-handed-pane',
            title: '根级交接终端',
            state: 'running',
            startedAt: 1700,
            worktreeId: 'wt-handed',
            paneKey: 'tab-9:leaf-3',
            note: 'handed-over'
          }
        ],
        runningTotal: 3,
        finished: [],
        finishedTotal: 0,
        failedTotal: 0
      }
    ]

    for (const workersBySession of [
      undefined,
      new Map<string, OrchestrationSessionWorker[]>([['root-bot', []]])
    ]) {
      const result = buildClientFallbackLineage({
        sessionId: 'root-bot',
        worktreeId: 'wt-1',
        environmentId: null,
        currentTitle: 'Bot 主会话',
        currentIsWorking: false,
        namingSnapshot,
        workers: [],
        workersBySession,
        botChats,
        copy
      })
      const ids = result.nodes.map((node) => node.id)
      expect(ids).toContain('session:root-bot')
      expect(ids).toContain('session:fork-child')
      expect(ids).toContain('worker:bot-auto-run')
      expect(ids).toContain('worker:bot-handed-pane')
      expect(ids).not.toContain('worker:within-other-child')
      expect(ids).not.toContain('worker:bot-deep-grandchild')
    }
  })

  it('forwards AbortSignal with abortableLocal and propagates abort without degrading (B17)', async () => {
    const controller = new AbortController()
    const abortErr = Object.assign(new Error('Runtime request aborted'), { name: 'AbortError' })
    const callRpc = vi.fn<SessionLineageRpcCaller>().mockImplementation(async () => {
      controller.abort()
      throw abortErr
    })
    const target = { kind: 'local' as const }

    await expect(
      fetchSessionLineageWithFallback({
        target,
        sessionId: 'sess-abort',
        worktreeId: 'wt-1',
        currentTitle: null,
        currentIsWorking: false,
        namingSnapshot: new Map(),
        workers: [],
        copy,
        signal: controller.signal,
        callRpc
      })
    ).rejects.toThrow('Runtime request aborted')

    expect(callRpc).toHaveBeenCalledWith(
      target,
      SESSION_LINEAGE_RPC_METHOD,
      { sessionId: 'sess-abort' },
      {
        suppressFeatureInteraction: true,
        background: true,
        signal: controller.signal,
        abortableLocal: true
      }
    )
  })
})
