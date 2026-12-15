// Wave 2 integration seam: replace the shared contract section below with
// `export * from '../../../../shared/chat-margins'` once ticket 1A merges.

export const SESSION_LINEAGE_RPC_METHOD = 'orchestration.sessionLineage' as const

export type SessionLineageParams = {
  sessionId: string
  maxDepth?: number
  maxNodes?: number
}

export type SessionLineageNodeKind =
  | 'root'
  | 'chat'
  | 'item'
  | 'worker'
  | 'fork'
  | 'cleared'
  | 'remote'

export type SessionLineageNodeStatus = 'working' | 'needs' | 'failed' | 'done' | 'settled' | 'idle'

export type SessionLineageNode = {
  id: string
  parentId: string | null
  kind: SessionLineageNodeKind
  sessionId: string | null
  dispatchId: string | null
  botItemId: string | null
  workspaceId: string | null
  environmentId: string | null
  label: string
  meta: string
  status: SessionLineageNodeStatus
  createdAt: number | null
  isCurrent: boolean
}

export type SessionLineageResult = {
  rootId: string
  currentNodeId: string
  nodes: SessionLineageNode[]
  clearedFromSessionId: string | null
  truncated: boolean
}

export type ChatMarginManualNote = {
  id: string
  text: string
  createdAt: number
  updatedAt: number
}

export type ChatMarginBriefState = {
  text: string
  generatedAt: number
  agentId: string
  model: string | null
  sourceMessageCount: number
}

export type ChatMarginMemoRecord = {
  schemaVersion: 1
  storageKey: string
  executionHostId: string
  sessionId: string
  brief: ChatMarginBriefState | null
  notes: ChatMarginManualNote[]
  updatedAt: number
}

export type ChatMarginGetMemoRequest = {
  executionHostId: string
  sessionId: string
  clearedFromSessionId?: string | null
}

export type ChatMarginGetMemoResult = {
  memo: ChatMarginMemoRecord | null
  preClearMemo: ChatMarginMemoRecord | null
  clearedInSession?: boolean
}

export type ChatMarginSaveMemoRequest = {
  executionHostId: string
  sessionId: string
  brief?: ChatMarginBriefState | null
  notes?: ChatMarginManualNote[]
}

export type ChatMarginSaveMemoResult = {
  memo: ChatMarginMemoRecord
}

export type ChatMarginDeleteMemoRequest = {
  executionHostId: string
  sessionId: string
}

export type ChatMarginBriefModelOption = {
  id: string
  agentId: string
  model: string | null
  label: string
  isDefault: boolean
  leavesCliHistory: boolean
}

export type ChatMarginTranscriptTurn = {
  role: 'user' | 'assistant'
  text: string
}

export type ChatMarginGenerateBriefRequest = {
  executionHostId: string
  sessionId: string
  agentId?: string
  model?: string | null
  language?: 'zh' | 'en' | 'auto'
  fallbackTranscript?: ChatMarginTranscriptTurn[]
}

export type ChatMarginGenerateBriefErrorCode =
  | 'EMPTY_TRANSCRIPT'
  | 'NO_AVAILABLE_MODEL'
  | 'GENERATION_FAILED'
  | 'CANCELLED'
  | 'TIMEOUT'

export type ChatMarginGenerateBriefResult =
  | {
      ok: true
      brief: ChatMarginBriefState
      memo: ChatMarginMemoRecord
    }
  | {
      ok: false
      errorCode: ChatMarginGenerateBriefErrorCode
      message: string
    }

export type ChatMarginsMemoUpdatedEvent = {
  storageKey: string
  memo: ChatMarginMemoRecord | null
}

export type ChatMarginsBridgeApi = {
  getMemo: (request: ChatMarginGetMemoRequest) => Promise<ChatMarginGetMemoResult>
  saveMemo: (request: ChatMarginSaveMemoRequest) => Promise<ChatMarginSaveMemoResult>
  deleteMemo: (request: ChatMarginDeleteMemoRequest) => Promise<void | { ok?: boolean }>
  generateBrief: (request: ChatMarginGenerateBriefRequest) => Promise<ChatMarginGenerateBriefResult>
  listBriefModels: (request?: {
    executionHostId?: string
    sessionId?: string
  }) => Promise<ChatMarginBriefModelOption[]>
  onMemoUpdated: (listener: (event: ChatMarginsMemoUpdatedEvent) => void) => () => void
}

// Renderer-only tree presentation extensions.
export type ChatMarginTreeNodeKind = SessionLineageNodeKind | 'subagent'

export type ChatMarginAutomationRunRef = {
  automationId: string
  runId: string
  hostId?: string | null
}

export type ChatMarginTreeNode = Omit<SessionLineageNode, 'kind'> & {
  kind: ChatMarginTreeNodeKind
  subagentId?: string | null
  paneKey?: string | null
  automationRun?: ChatMarginAutomationRunRef | null
  neverStarted?: boolean
}

export type ChatMarginTreeModel = {
  rootId: string
  currentNodeId: string
  nodes: ChatMarginTreeNode[]
  clearedFromSessionId: string | null
  truncated: boolean
}

export type ChatMarginSpanPreset = 'compact' | 'normal' | 'airy'

export const CHAT_MARGIN_SPAN_SCALE_Y: Readonly<Record<ChatMarginSpanPreset, number>> = {
  compact: 0.72,
  normal: 1,
  airy: 1.32
}

export function chatMarginMemoStorageKey(executionHostId: string, sessionId: string): string {
  return `${executionHostId}:${sessionId}`
}
