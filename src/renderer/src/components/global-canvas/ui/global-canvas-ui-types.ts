import type { CanvasMeasuredSizes } from './use-canvas-node-sizes'

export type GlobalCanvasGroupingMode = 'host' | 'project'

export type GlobalCanvasScopeFilter = 'active' | '7d' | 'with_settled'

export type GlobalCanvasNoteColor = 'amber' | 'sage' | 'sky' | 'lavender' | 'neutral'

export type GlobalCanvasNoteRecord = {
  id: string
  text: string
  x: number
  y: number
  width?: number
  color?: GlobalCanvasNoteColor
  createdAt: number
  updatedAt: number
}

export type CanvasViewport = {
  panX: number
  panY: number
  zoom: number
}

export type CanvasPoint = {
  x: number
  y: number
}

export type CanvasHostResourceWorktree = {
  id: string
  label: string
  cpu: number
  memory: number
  sessionCount: number
}

export type CanvasHostResourceBreakdown = {
  app?: { cpu: number; memory: number }
  agents?: { count: number; cpu: number; memory: number }
  terminals?: { count: number; cpu: number; memory: number }
  browsers?: { count: number; cpu: number; memory: number }
  worktrees: CanvasHostResourceWorktree[]
  unattributedTerminalCount?: number
}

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
  breakdown?: CanvasHostResourceBreakdown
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

export type CanvasQuickPeekMessage = {
  id: string
  role: 'user' | 'assistant'
  text: string
  timestamp?: number
}

export type CanvasQuickPeekState = {
  rowKey: string
  loading: boolean
  error?: string | null
  sessionBrief?: { text: string; updatedAt?: number; epoch?: number } | null
  messages: CanvasQuickPeekMessage[]
  fallbackSummary?: string | null
  contextUsagePercent?: number | null
}

export type CanvasProjectFrameModel = {
  groupKey: string
  label: string
  kind: 'bot' | 'project'
  x: number
  y: number
  width: number
  height: number
  sessionCount: number
}

export type CanvasFocusJumpRequest = {
  rowKey: string
  seq: number
}

export type CanvasNoteUpdatePatch = {
  text?: string
  color?: GlobalCanvasNoteColor
  width?: number
}

export type CanvasActiveDragPreview =
  | { kind: 'card'; id: string; dx: number; dy: number }
  | { kind: 'host'; id: string; dx: number; dy: number }
  | { kind: 'note'; id: string; dx: number; dy: number }

export type CanvasBoardLayout = {
  cardPositions: Readonly<Record<string, CanvasPoint>>
  projectFrames: readonly CanvasProjectFrameModel[]
}

export type GlobalCanvasBoardProps = Partial<CanvasBoardLayout> & {
  hosts: readonly CanvasHostHubModel[]
  cards: readonly CanvasSessionCardModel[]
  resolveLayout?: (sizes: CanvasMeasuredSizes) => CanvasBoardLayout
  hostPositions: Readonly<Record<string, CanvasPoint>>
  edges: readonly CanvasLineageEdgeModel[]
  notes: readonly GlobalCanvasNoteRecord[]
  trayCards: readonly CanvasSessionCardModel[]
  groupingMode: GlobalCanvasGroupingMode
  scopeFilter: GlobalCanvasScopeFilter
  viewport: CanvasViewport
  canUndoArrange: boolean
  quickPeek: CanvasQuickPeekState | null
  focusJumpRequest: CanvasFocusJumpRequest | null
  onChangeGroupingMode: (mode: GlobalCanvasGroupingMode) => void
  onChangeScopeFilter: (scope: GlobalCanvasScopeFilter) => void
  onCommitViewport: (viewport: CanvasViewport) => void
  onCommitCardPosition: (rowKey: string, position: CanvasPoint) => void
  onCommitHostColumnMove: (hostId: string, hostPosition: CanvasPoint, delta: CanvasPoint) => void
  onArrange: () => void
  onUndoArrange: () => void
  onOpenQuickPeek: (rowKey: string) => void
  onCloseQuickPeek: () => void
  onOpenFullConversation: (rowKey: string) => void
  onSettleCard: (rowKey: string) => void
  onTuckToTray: (rowKey: string) => void
  onRestoreFromTray: (rowKey: string, dropPosition?: CanvasPoint) => void
  onCreateNote: (initialPosition: CanvasPoint) => void
  onUpdateNote: (noteId: string, patch: CanvasNoteUpdatePatch) => void
  onDeleteNote: (noteId: string) => void
  onCommitNotePosition: (noteId: string, position: CanvasPoint) => void
  onCloseCanvas: () => void
  onConsumeFocusJump: (seq: number) => void
}

export type GlobalCanvasTitlebarToggleProps = {
  active: boolean
  onToggle: () => void
  className?: string
}
