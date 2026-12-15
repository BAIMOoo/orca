export type GlobalCanvasGroupingMode = 'host' | 'project'
export type GlobalCanvasScopeFilter = 'active' | '7d' | 'with_settled'
export type CanvasViewport = { panX: number; panY: number; zoom: number }

type ResourceUsage = { cpu: number; memory: number }
type CountedResourceUsage = ResourceUsage & { count: number }

export type CanvasHostResourceSummary = {
  status: 'ready' | 'loading' | 'update-required' | 'unreachable' | 'paused'
  hostMemoryUsedBytes?: number
  hostMemoryTotalBytes?: number
  hostMemoryPercent?: number
  cpuCoreCount?: number
  loadAverage1m?: number
  trackedProcessCpuPercent?: number
  trackedProcessMemoryBytes?: number
  appMemoryBytes?: number
  appCpuPercent?: number
  breakdownSupported: boolean
  breakdown?: {
    app?: ResourceUsage
    agents?: CountedResourceUsage
    terminals?: CountedResourceUsage
    browsers?: CountedResourceUsage
    worktrees: (ResourceUsage & { id: string; label: string; sessionCount: number })[]
    unattributedTerminalCount?: number
  }
  updatedAt?: number
}

export type CanvasHostHubModel = {
  hostId: string
  environmentId: string | null
  label: string
  isLocal: boolean
  connectionState: string
  isOnline: boolean
  sessionCount: number
  attentionCount: number
  workingCount: number
  resources: CanvasHostResourceSummary | null
}

export type CanvasSessionVisualState =
  | 'needs_you'
  | 'failed'
  | 'working'
  | 'done_unread'
  | 'settled'
  | 'idle'

export type CanvasSessionCardModel = {
  rowKey: string
  hostId: string
  hostLabel: string
  groupKey: string
  groupLabel: string
  groupKind: 'bot' | 'project'
  title: string
  subtitle?: string
  kind: 'bot-home' | 'bot-chat' | 'session' | 'worktree'
  visualState: CanvasSessionVisualState
  isProtectedViewed?: boolean
  canSettle: boolean
  lastActivityAt: number | null
  summaryPreview?: string
  contextUsagePercent?: number | null
  avatarUrl?: string | null
  pixelAvatarId?: string | null
  agentKind?: string | null
  tuckedInTray: boolean
  slotOrder: number
  executionHostId?: string
  sessionId?: string | null
  tabRef?: { tabId?: string; groupId?: string; paneKey?: string } | null
  customSize?: { width: number; height: number } | null
}

export type CanvasLineageEdgeModel = {
  id: string
  fromRowKey: string
  toRowKey: string
  kind: 'same-host' | 'cross-host'
  source: 'orchestration' | 'fork' | 'session-lineage' | 'remote-dispatch'
  label?: string
}

export type CanvasQuickPeekState = {
  rowKey: string
  loading: boolean
  error?: string | null
  sessionBrief?: { text: string; updatedAt?: number; epoch?: number } | null
  messages: { id: string; role: 'user' | 'assistant'; text: string; timestamp?: number }[]
  fallbackSummary?: string | null
  contextUsagePercent?: number | null
}
