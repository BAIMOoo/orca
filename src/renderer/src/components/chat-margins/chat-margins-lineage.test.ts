import { afterEach, describe, expect, it, vi } from 'vitest'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import type { AgentSessionConversationNames } from '../../../../shared/agent-session/conversation-naming/agent-session-conversation-names'
import type { StructuredAgentSubagentRoster } from '../../../../shared/agent-session/view/structured-agent-session-subagent-roster'
import type { OrchestrationSessionWorker } from '../../../../shared/orchestration-session-workers'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { getChatMarginsCopy } from './chat-margins-i18n'
import {
  fetchSessionLineageWithFallback,
  mergeSubagentRosterIntoLineage,
  resetUnsupportedLineageHostsForTest,
  type SessionLineageRpcCaller
} from './chat-margins-lineage'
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
          }
        ],
        finishedTotal: 1,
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
})
