import type {
  ChatMarginGetMemoRequest,
  ChatMarginGetMemoResult,
  ChatMarginSaveMemoRequest,
  ChatMarginSaveMemoResult
} from '../../shared/chat-margins'
import type { ChatMarginsMemoStore } from './chat-margins-memo-store'
import {
  DEFAULT_REMOTE_CLEAR_SCAN_PAGES,
  readRemoteChatClearBoundary
} from './chat-margins-remote-history'

export async function resolveRemoteMemoGet(args: {
  directory: string
  environmentId: string | null
  input: ChatMarginGetMemoRequest
  memos: Pick<ChatMarginsMemoStore, 'get' | 'getClearState'>
  signal?: AbortSignal
  maxPages?: number
  timeoutMs?: number
}): Promise<ChatMarginGetMemoResult> {
  const { directory, environmentId, input, memos, signal, maxPages, timeoutMs } = args
  const clearState = memos.getClearState(input)
  const remoteCheck = environmentId
    ? await readRemoteChatClearBoundary(directory, environmentId, input.sessionId, signal, {
        ...(clearState.hasBrief && clearState.briefAnchorSequence !== null
          ? {
              afterSequence: clearState.briefAnchorSequence,
              ...(clearState.briefAnchorEpoch !== null
                ? { expectedEpoch: clearState.briefAnchorEpoch }
                : {})
            }
          : {}),
        maxPages: maxPages ?? (clearState.hasBrief ? DEFAULT_REMOTE_CLEAR_SCAN_PAGES : 4),
        ...(timeoutMs !== undefined ? { timeoutMs } : {})
      })
    : null
  const epochMismatch =
    remoteCheck?.ok === true &&
    clearState.briefAnchorEpoch !== null &&
    remoteCheck.epoch !== clearState.briefAnchorEpoch
  const briefVerified = remoteCheck?.ok === true && remoteCheck.verifiedComplete && !epochMismatch
  return memos.get(input, {
    clearAt: remoteCheck?.ok ? (remoteCheck.boundary?.clearAt ?? null) : null,
    clearBoundaryId: remoteCheck?.ok ? (remoteCheck.boundary?.boundaryId ?? null) : null,
    briefVerified
  })
}

export async function resolveRemoteMemoSave(args: {
  directory: string
  environmentId: string | null
  input: ChatMarginSaveMemoRequest
  memos: Pick<ChatMarginsMemoStore, 'save'>
  signal?: AbortSignal
  timeoutMs?: number
}): Promise<ChatMarginSaveMemoResult> {
  const { directory, environmentId, input, memos, signal, timeoutMs = 2_500 } = args
  // Notes-only saves persist straight to local sidecar SQLite without waiting on remote history.
  if (input.brief === undefined) {
    return { memo: memos.save(input, null) }
  }
  const remoteCheck = environmentId
    ? await readRemoteChatClearBoundary(directory, environmentId, input.sessionId, signal, {
        maxPages: 1,
        timeoutMs
      })
    : null
  const boundary = remoteCheck?.ok ? remoteCheck.boundary : null
  return {
    memo: memos.save(
      input,
      boundary || remoteCheck?.ok
        ? {
            ...(boundary
              ? { clearAt: boundary.clearAt, clearBoundaryId: boundary.boundaryId }
              : {}),
            ...(remoteCheck?.ok
              ? {
                  briefAnchorSequence: remoteCheck.tailSequence,
                  briefAnchorEpoch: remoteCheck.epoch
                }
              : {})
          }
        : null
    )
  }
}
