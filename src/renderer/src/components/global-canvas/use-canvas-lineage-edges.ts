import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { rowIdentities } from '@/runtime/agent-orchestration/orchestration-row-identities'
import { selectVisibleAgentOrchestration } from '@/runtime/agent-orchestration/visible-agent-orchestration'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import { useAppStore } from '@/store'
import {
  canvasRuntimeTarget,
  computeCanvasLineageEdges,
  loadCanvasLineage,
  readCanvasLiveLineage,
  type CanvasLineageCard,
  type CanvasLineageSnapshot
} from './core/global-canvas-lineage'

type Seeds = Parameters<typeof loadCanvasLineage>[0]

function createLiveLineageReader(onlineHostIds: ReadonlySet<string>) {
  const feeds = [...onlineHostIds].flatMap((hostId) => {
    const target = canvasRuntimeTarget(hostId)
    return target ? [getStructuredAgentSessionStatusFeed(target)] : []
  })
  let cache:
    | { inputs: readonly unknown[]; snapshot: ReturnType<typeof readCanvasLiveLineage> }
    | undefined
  return {
    getSnapshot() {
      const state = useAppStore.getState()
      const inputs = [
        selectVisibleAgentOrchestration(state),
        state.remoteAgentOrchestrationByHost,
        rowIdentities(state),
        ...feeds.map((feed) => feed.getNamingRevision())
      ]
      if (!cache || inputs.some((input, index) => input !== cache?.inputs[index])) {
        cache = { inputs, snapshot: readCanvasLiveLineage(state, onlineHostIds) }
      }
      return cache.snapshot
    },
    subscribe(listener: () => void) {
      const stops = [
        useAppStore.subscribe(listener),
        ...feeds.map((feed) => feed.subscribe(listener))
      ]
      return () => stops.forEach((stop) => stop())
    }
  }
}

function lineageSeedKey(
  cards: readonly CanvasLineageCard[],
  onlineHostIds: ReadonlySet<string>
): string {
  const seeds = cards
    .flatMap(({ hostId, sessionId }) =>
      sessionId && onlineHostIds.has(hostId) ? [{ hostId, sessionId }] : []
    )
    .sort((a, b) => a.hostId.localeCompare(b.hostId) || a.sessionId.localeCompare(b.sessionId))
  const firstByHost = new Map<string, Seeds[number]>()
  const remaining: Seeds[number][] = []
  for (const seed of seeds) {
    if (firstByHost.has(seed.hostId)) {
      remaining.push(seed)
    } else {
      firstByHost.set(seed.hostId, seed)
    }
  }
  return JSON.stringify([...firstByHost.values(), ...remaining])
}

export function useCanvasLineageEdges(
  cards: readonly CanvasLineageCard[],
  onlineHostIds: ReadonlySet<string>
) {
  const reader = useMemo(() => createLiveLineageReader(onlineHostIds), [onlineHostIds])
  const live = useSyncExternalStore(reader.subscribe, reader.getSnapshot)
  // The same visible session addresses keep their in-flight request across sidebar status updates.
  const seedKey = useMemo(() => lineageSeedKey(cards, onlineHostIds), [cards, onlineHostIds])
  const [loaded, setLoaded] = useState<{ seedKey: string; snapshots: CanvasLineageSnapshot[] }>()
  useEffect(() => {
    const seeds: Seeds = JSON.parse(seedKey)
    if (seeds.length === 0) {
      return
    }
    const abort = new AbortController()
    const hosts = new Set(seeds.map(({ hostId }) => hostId))
    void loadCanvasLineage(seeds, hosts, abort.signal).then((snapshots) => {
      if (!abort.signal.aborted) {
        setLoaded({ seedKey, snapshots })
      }
    })
    return () => abort.abort()
  }, [seedKey])

  return useMemo(
    () =>
      computeCanvasLineageEdges({
        ...live,
        cards,
        onlineHostIds,
        snapshots: loaded?.seedKey === seedKey ? loaded.snapshots : undefined
      }),
    [cards, live, loaded, onlineHostIds, seedKey]
  )
}
