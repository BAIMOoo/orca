export * from '../../../../shared/chat-margins'

import type {
  ChatMarginGenerateBriefRequest,
  ChatMarginGenerateBriefResult,
  ChatMarginMemoUpdated,
  SessionLineageNode
} from '../../../../shared/chat-margins'

export type SessionLineageNodeKind = SessionLineageNode['kind']
export type SessionLineageNodeStatus = SessionLineageNode['status']
export type ChatMarginTranscriptTurn = NonNullable<
  ChatMarginGenerateBriefRequest['fallbackTranscript']
>[number]
export type ChatMarginGenerateBriefErrorCode = Extract<
  ChatMarginGenerateBriefResult,
  { ok: false }
>['errorCode']
export type ChatMarginsMemoUpdatedEvent = ChatMarginMemoUpdated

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
