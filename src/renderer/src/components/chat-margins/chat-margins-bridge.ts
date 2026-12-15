import {
  chatMarginMemoStorageKey,
  type ChatMarginBriefModelOption,
  type ChatMarginDeleteMemoRequest,
  type ChatMarginGenerateBriefRequest,
  type ChatMarginGenerateBriefResult,
  type ChatMarginGetMemoRequest,
  type ChatMarginGetMemoResult,
  type ChatMarginMemoRecord,
  type ChatMarginSaveMemoRequest,
  type ChatMarginSaveMemoResult,
  type ChatMarginsBridgeApi,
  type ChatMarginsMemoUpdatedEvent
} from './chat-margins-contracts'

const fallbackStore = new Map<string, ChatMarginMemoRecord>()
const fallbackListeners = new Set<(event: ChatMarginsMemoUpdatedEvent) => void>()

function isBridgeCandidate(value: unknown): value is Partial<ChatMarginsBridgeApi> {
  return value !== null && typeof value === 'object'
}

function getNativeBridge(): Partial<ChatMarginsBridgeApi> | null {
  if (typeof window === 'undefined') {
    return null
  }
  const api: unknown = Reflect.get(window, 'api')
  if (!api || typeof api !== 'object') {
    return null
  }
  const candidate: unknown = Reflect.get(api, 'chatMargins')
  return isBridgeCandidate(candidate) ? candidate : null
}

export function hasNativeChatMarginsBridge(): boolean {
  const bridge = getNativeBridge()
  return Boolean(
    bridge &&
    typeof bridge.getMemo === 'function' &&
    typeof bridge.saveMemo === 'function' &&
    typeof bridge.generateBrief === 'function'
  )
}

export function hasNativeChatMarginsGetMemo(): boolean {
  const bridge = getNativeBridge()
  return Boolean(bridge && typeof bridge.getMemo === 'function')
}

export function readFallbackChatMarginMemo(
  request: ChatMarginGetMemoRequest
): ChatMarginGetMemoResult {
  const key = chatMarginMemoStorageKey(request.executionHostId, request.sessionId)
  const memo = fallbackStore.get(key) ?? null
  const preClearKey = request.clearedFromSessionId
    ? chatMarginMemoStorageKey(request.executionHostId, request.clearedFromSessionId)
    : null
  const preClearMemo = preClearKey ? (fallbackStore.get(preClearKey) ?? null) : null
  return { memo, preClearMemo, clearedInSession: false }
}

function emitFallbackUpdate(event: ChatMarginsMemoUpdatedEvent): void {
  for (const listener of fallbackListeners) {
    listener(event)
  }
}

export async function getChatMarginMemo(
  request: ChatMarginGetMemoRequest
): Promise<ChatMarginGetMemoResult> {
  const bridge = getNativeBridge()
  if (bridge && typeof bridge.getMemo === 'function') {
    return bridge.getMemo(request)
  }
  return readFallbackChatMarginMemo(request)
}

export async function saveChatMarginMemo(
  request: ChatMarginSaveMemoRequest
): Promise<ChatMarginSaveMemoResult> {
  const bridge = getNativeBridge()
  if (bridge && typeof bridge.saveMemo === 'function') {
    return bridge.saveMemo(request)
  }
  const storageKey = chatMarginMemoStorageKey(request.executionHostId, request.sessionId)
  const existing = fallbackStore.get(storageKey)
  const nextMemo: ChatMarginMemoRecord = {
    schemaVersion: 1,
    storageKey,
    executionHostId: request.executionHostId,
    sessionId: request.sessionId,
    brief: request.brief !== undefined ? request.brief : (existing?.brief ?? null),
    notes: request.notes !== undefined ? request.notes : (existing?.notes ?? []),
    updatedAt: Date.now()
  }
  fallbackStore.set(storageKey, nextMemo)
  emitFallbackUpdate({
    storageKey,
    memo: nextMemo
  })
  return { memo: nextMemo }
}

export async function deleteChatMarginMemo(request: ChatMarginDeleteMemoRequest): Promise<void> {
  const bridge = getNativeBridge()
  if (bridge && typeof bridge.deleteMemo === 'function') {
    await bridge.deleteMemo(request)
    return
  }
  const storageKey = chatMarginMemoStorageKey(request.executionHostId, request.sessionId)
  fallbackStore.delete(storageKey)
  emitFallbackUpdate({
    storageKey,
    memo: null
  })
}

export async function generateChatMarginBrief(
  request: ChatMarginGenerateBriefRequest
): Promise<ChatMarginGenerateBriefResult> {
  const bridge = getNativeBridge()
  if (bridge && typeof bridge.generateBrief === 'function') {
    return bridge.generateBrief(request)
  }
  return {
    ok: false,
    errorCode: 'NO_AVAILABLE_MODEL',
    message: ''
  }
}

export async function listChatMarginBriefModels(request?: {
  executionHostId?: string
  sessionId?: string
}): Promise<ChatMarginBriefModelOption[]> {
  const bridge = getNativeBridge()
  if (bridge && typeof bridge.listBriefModels === 'function') {
    try {
      const models = await bridge.listBriefModels(request)
      return Array.isArray(models) ? models : []
    } catch {
      return []
    }
  }
  return []
}

export function subscribeChatMarginMemoUpdates(
  listener: (event: ChatMarginsMemoUpdatedEvent) => void
): () => void {
  const bridge = getNativeBridge()
  if (bridge && typeof bridge.onMemoUpdated === 'function') {
    return bridge.onMemoUpdated(listener)
  }
  fallbackListeners.add(listener)
  return () => {
    fallbackListeners.delete(listener)
  }
}

export function resetFallbackChatMarginsStoreForTest(): void {
  fallbackStore.clear()
  fallbackListeners.clear()
}
