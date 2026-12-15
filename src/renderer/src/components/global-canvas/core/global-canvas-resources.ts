import { useMemo } from 'react'
import { useAppStore } from '@/store/index'
import { useRuntimeHostResources } from '@/components/status-bar/host-connections/use-runtime-host-resources'
import type { RuntimeHostResourceResult } from '@/components/status-bar/host-connections/runtime-host-resources'
import { useResourceMemorySnapshot } from '@/components/status-bar/resources/use-resource-memory-snapshot'
import { useResourceViewVisible } from '@/components/status-bar/resources/use-resource-view-visible'
import type {
  MemorySnapshot,
  WorktreeMemory
} from '../../../../../shared/diagnostics/process-stats-types'
import type { CanvasHostHubModel, CanvasHostResourceSummary } from './global-canvas-types'
import { useCanvasOpen } from './global-canvas-visibility-store'

type CanvasResourceHost = Pick<
  CanvasHostHubModel,
  'hostId' | 'environmentId' | 'isOnline' | 'isLocal'
>

function empty(status: CanvasHostResourceSummary['status']): CanvasHostResourceSummary {
  return { status, breakdownSupported: false }
}

function summarizeWorktrees(worktrees: readonly WorktreeMemory[]) {
  const terminals = { count: 0, cpu: 0, memory: 0 }
  const agents = { count: 0, cpu: 0, memory: 0 }
  const rows = worktrees.map((worktree) => {
    for (const session of worktree.sessions) {
      terminals.count++
      terminals.cpu += session.cpu
      terminals.memory += session.memory
    }
    for (const chat of worktree.chats ?? []) {
      agents.count++
      agents.cpu += chat.cpu
      agents.memory += chat.memory
    }
    return {
      id: worktree.worktreeId,
      label: worktree.worktreeName,
      cpu: worktree.cpu,
      memory: worktree.memory,
      sessionCount: worktree.sessions.length + (worktree.chats?.length ?? 0)
    }
  })
  return {
    worktrees: rows,
    ...(terminals.count > 0 ? { terminals } : {}),
    ...(agents.count > 0 ? { agents } : {})
  }
}

function toCanvasResources(
  sample: Omit<Extract<RuntimeHostResourceResult, { status: 'sampled' }>, 'status'>
): CanvasHostResourceSummary {
  const { host, app, unattributedTerminalCount, totalCpu, totalMemory, collectedAt } = sample
  return {
    status: 'ready',
    hostMemoryUsedBytes: host?.usedMemory,
    hostMemoryTotalBytes: host?.totalMemory,
    hostMemoryPercent: host?.memoryUsagePercent,
    cpuCoreCount: host?.cpuCoreCount,
    loadAverage1m: host?.loadAverage1m,
    trackedProcessCpuPercent: totalCpu,
    trackedProcessMemoryBytes: totalMemory,
    appMemoryBytes: app?.memory,
    appCpuPercent: app?.cpu,
    breakdownSupported: sample.breakdownSupported ?? false,
    breakdown: {
      ...summarizeWorktrees(sample.worktrees),
      app: app ? { cpu: app.cpu, memory: app.memory } : undefined,
      unattributedTerminalCount
    },
    updatedAt: collectedAt
  }
}

export function summarizeCanvasRemoteResources(
  result?: RuntimeHostResourceResult
): CanvasHostResourceSummary {
  return result?.status === 'sampled'
    ? toCanvasResources(result)
    : empty(result?.status ?? 'loading')
}

export function summarizeCanvasLocalResources(
  snapshot: MemorySnapshot | null,
  error: string | null
): CanvasHostResourceSummary {
  return snapshot
    ? toCanvasResources({ ...snapshot, breakdownSupported: true })
    : empty(error ? 'unreachable' : 'loading')
}

// Mount one sampler for the canvas and share its results with all hubs and drawers.
export function useGlobalCanvasResources(
  hosts: readonly CanvasResourceHost[]
): ReadonlyMap<string, CanvasHostResourceSummary> {
  const canvasOpen = useCanvasOpen()
  const viewVisible = useResourceViewVisible()
  const active = canvasOpen && viewVisible
  useResourceMemorySnapshot(active)
  const snapshot = useAppStore((state) => (active ? state.memorySnapshot : null))
  const error = useAppStore((state) => (active ? state.memorySnapshotError : null))
  const environmentIds = useMemo(
    () =>
      [
        ...new Set(
          hosts.flatMap((host) => (host.isOnline && host.environmentId ? [host.environmentId] : []))
        )
      ].sort(),
    [hosts]
  )
  const remote = useRuntimeHostResources(active, environmentIds, 2_000)
  return useMemo(() => {
    const byHost = new Map<string, CanvasHostResourceSummary>()
    for (const host of hosts) {
      const resource =
        !active || !host.isOnline
          ? empty('paused')
          : host.isLocal
            ? summarizeCanvasLocalResources(snapshot, error)
            : summarizeCanvasRemoteResources(
                host.environmentId ? remote[host.environmentId] : undefined
              )
      byHost.set(host.hostId, resource)
    }
    return byHost
  }, [active, hosts, snapshot, error, remote])
}
