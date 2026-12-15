import { expect, it, vi } from 'vitest'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import type { SessionLineageNode, SessionLineageResult } from '../../../../../shared/chat-margins'
import { computeCanvasLineageEdges, loadCanvasLineage } from './global-canvas-lineage'

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: vi.fn() }))

function node(
  init: Pick<SessionLineageNode, 'id' | 'sessionId' | 'parentId' | 'kind'>
): SessionLineageNode {
  return {
    environmentId: null,
    dispatchId: null,
    botItemId: null,
    workspaceId: 'same-worktree',
    label: 'Same directory',
    meta: '',
    status: 'idle',
    createdAt: null,
    isCurrent: false,
    ...init
  }
}

it('requires a unique remote dispatch and a reachable compatible target', () => {
  const parent = { rowKey: 'a', hostId: 'local', sessionId: 'same-session' }
  const child = { rowKey: 'b', hostId: 'runtime:paired', sessionId: 'same-session' }
  const onlineHostIds = new Set(['local', 'runtime:paired'])
  const root = node({ id: 'root', sessionId: parent.sessionId, parentId: null, kind: 'root' })
  const remote = {
    ...node({ id: 'remote', sessionId: null, parentId: 'root', kind: 'remote' }),
    environmentId: 'paired',
    dispatchId: 'dispatch-1'
  }
  const result = {
    rootId: 'root',
    currentNodeId: 'root',
    clearedFromSessionId: null,
    truncated: false
  }
  const snapshots = [{ hostId: parent.hostId, result: { ...result, nodes: [root, remote] } }]
  expect(computeCanvasLineageEdges({ cards: [parent, child], onlineHostIds, snapshots })).toEqual(
    []
  )

  const destination = { ...root, dispatchId: 'dispatch-1' }
  const verified = [
    ...snapshots,
    { hostId: child.hostId, result: { ...result, nodes: [destination] } }
  ]
  expect(
    computeCanvasLineageEdges({ cards: [parent, child], onlineHostIds, snapshots: verified })
  ).toMatchObject([
    { fromRowKey: 'a', toRowKey: 'b', kind: 'cross-host', source: 'remote-dispatch' }
  ])
  expect(
    computeCanvasLineageEdges({
      cards: [
        parent,
        child,
        { ...child, rowKey: 'c', sessionId: 'other-session', dispatchId: 'dispatch-1' }
      ],
      onlineHostIds,
      snapshots: verified
    })
  ).toEqual([])
  expect(
    computeCanvasLineageEdges({
      cards: [parent, child],
      onlineHostIds: new Set(['local']),
      snapshots: verified
    })
  ).toEqual([])
})

it('keeps proven same-host orchestration and fork relationships on a paired host', () => {
  const hostId = 'runtime:paired'
  expect(
    computeCanvasLineageEdges({
      cards: [
        { rowKey: 'parent', hostId, sessionId: 's1', paneKey: 'p1' },
        { rowKey: 'worker', hostId, sessionId: 's2', paneKey: 'p2' },
        { rowKey: 'fork', hostId, sessionId: 's3', paneKey: 'p3' }
      ],
      onlineHostIds: new Set([hostId]),
      orchestration: { p2: { taskId: 'task', dispatchId: 'dispatch', parentPaneKey: 'p1' } },
      orchestrationHosts: new Map([['p2', hostId]]),
      forks: new Map([[hostId, new Map([['s3', 's1']])]])
    })
  ).toMatchObject([
    { fromRowKey: 'parent', toRowKey: 'worker', kind: 'same-host', source: 'orchestration' },
    { fromRowKey: 'parent', toRowKey: 'fork', kind: 'same-host', source: 'fork' }
  ])
})

function tree(root: string, ...nodes: SessionLineageNode[]): SessionLineageResult {
  return {
    rootId: root,
    currentNodeId: root,
    clearedFromSessionId: null,
    truncated: false,
    nodes: [node({ id: root, sessionId: root, parentId: null, kind: 'root' }), ...nodes]
  }
}

it('B2_item_node preserves the session edge through an Item and omits a cyclic chain', () => {
  const item = node({ id: 'item-61', parentId: 'coordinator', kind: 'item', sessionId: null })
  const worker = node({ id: 'worker', parentId: item.id, kind: 'worker', sessionId: 'worker' })
  const input = {
    cards: [
      { rowKey: 'coordinator-card', hostId: 'local', sessionId: 'coordinator' },
      { rowKey: 'worker-card', hostId: 'local', sessionId: 'worker' }
    ],
    onlineHostIds: new Set(['local'])
  }
  expect(
    computeCanvasLineageEdges({
      ...input,
      snapshots: [{ hostId: 'local', result: tree('coordinator', item, worker) }]
    })
  ).toEqual([
    {
      id: '["coordinator-card","worker-card"]',
      fromRowKey: 'coordinator-card',
      toRowKey: 'worker-card',
      kind: 'same-host',
      source: 'session-lineage'
    }
  ])
  const secondItem = node({ id: 'item-62', parentId: item.id, kind: 'item', sessionId: null })
  const cycle = tree('coordinator', { ...item, parentId: secondItem.id }, secondItem, worker)
  expect(
    computeCanvasLineageEdges({ ...input, snapshots: [{ hostId: 'local', result: cycle }] })
  ).toEqual([])
})

it('B3_multi_tree_seeds loads distinct trees once per host and session', async () => {
  const first = tree(
    'coordinator',
    node({ id: 'worker', parentId: 'coordinator', kind: 'worker', sessionId: 'worker' }),
    {
      ...node({
        id: 'remote-worker',
        parentId: 'coordinator',
        kind: 'remote',
        sessionId: 'worker'
      }),
      environmentId: 'paired'
    }
  )
  const second = tree('independent')
  const paired = tree('worker')
  vi.mocked(callRuntimeRpc).mockImplementation(async (target, _method, params) => {
    if (target.kind === 'environment') {
      return paired
    }
    return params &&
      typeof params === 'object' &&
      'sessionId' in params &&
      params.sessionId === 'independent'
      ? second
      : first
  })
  const onlineHostIds = new Set(['local', 'runtime:paired'])
  await expect(
    loadCanvasLineage(
      [
        { hostId: 'local', sessionId: 'coordinator' },
        { hostId: 'local', sessionId: 'worker' },
        { hostId: 'local', sessionId: 'coordinator' },
        { hostId: 'local', sessionId: 'independent' },
        { hostId: 'runtime:paired', sessionId: 'worker' }
      ],
      onlineHostIds
    )
  ).resolves.toEqual([
    { hostId: 'local', result: first },
    { hostId: 'local', result: second },
    { hostId: 'runtime:paired', result: paired }
  ])
})

it('B3_method_not_found skips further seeds only for the unsupported host', async () => {
  const local = tree('local-session')
  vi.mocked(callRuntimeRpc)
    .mockRejectedValueOnce(
      new RuntimeRpcCallError({
        id: 'lineage-rpc',
        ok: false,
        error: { code: 'method_not_found', message: 'Lineage RPC is unavailable' }
      })
    )
    .mockImplementation(async (target) => (target.kind === 'local' ? local : tree('unattempted')))
  await expect(
    loadCanvasLineage(
      [
        { hostId: 'runtime:legacy', sessionId: 'first' },
        { hostId: 'runtime:legacy', sessionId: 'unattempted' },
        { hostId: 'local', sessionId: 'local-session' }
      ],
      new Set(['local', 'runtime:legacy'])
    )
  ).resolves.toEqual([{ hostId: 'local', result: local }])
})
