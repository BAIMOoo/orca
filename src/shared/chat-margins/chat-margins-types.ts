export const SESSION_LINEAGE_RPC_METHOD = 'orchestration.sessionLineage'

export type SessionLineageParams = {
  sessionId: string
  maxDepth?: number
  maxNodes?: number
}

export type SessionLineageNode = {
  id: string
  parentId: string | null
  kind: 'root' | 'chat' | 'item' | 'worker' | 'fork' | 'cleared' | 'remote'
  sessionId: string | null
  dispatchId: string | null
  botItemId: string | null
  workspaceId: string | null
  environmentId: string | null
  label: string
  meta: string
  status: 'working' | 'needs' | 'failed' | 'done' | 'settled' | 'idle'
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

export type ChatMarginSaveMemoResult = { memo: ChatMarginMemoRecord }

export type ChatMarginDeleteMemoRequest = { executionHostId: string; sessionId: string }

export type ChatMarginBriefModelOption = {
  id: string
  agentId: string
  model: string | null
  label: string
  isDefault: boolean
  leavesCliHistory: boolean
}

export type ChatMarginGenerateBriefRequest = {
  executionHostId: string
  sessionId: string
  agentId?: string
  model?: string | null
  language?: 'zh' | 'en' | 'auto'
  fallbackTranscript?: { role: 'user' | 'assistant'; text: string }[]
}

export type ChatMarginGenerateBriefResult =
  | { ok: true; brief: ChatMarginBriefState; memo: ChatMarginMemoRecord }
  | {
      ok: false
      errorCode:
        | 'EMPTY_TRANSCRIPT'
        | 'NO_AVAILABLE_MODEL'
        | 'GENERATION_FAILED'
        | 'CANCELLED'
        | 'TIMEOUT'
      message: string
    }

export type ChatMarginMemoUpdated = { storageKey: string; memo: ChatMarginMemoRecord | null }

export type ChatMarginsBridgeApi = {
  getMemo: (request: ChatMarginGetMemoRequest) => Promise<ChatMarginGetMemoResult>
  saveMemo: (request: ChatMarginSaveMemoRequest) => Promise<ChatMarginSaveMemoResult>
  deleteMemo: (request: ChatMarginDeleteMemoRequest) => Promise<void>
  generateBrief: (request: ChatMarginGenerateBriefRequest) => Promise<ChatMarginGenerateBriefResult>
  listBriefModels: () => Promise<ChatMarginBriefModelOption[]>
  onMemoUpdated: (listener: (event: ChatMarginMemoUpdated) => void) => () => void
}
