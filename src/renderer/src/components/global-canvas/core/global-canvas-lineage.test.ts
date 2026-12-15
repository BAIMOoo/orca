import { expect, it } from 'vitest'
import type { SessionLineageNode } from '../../../../../shared/chat-margins'
import { computeCanvasLineageEdges } from './global-canvas-lineage'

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
