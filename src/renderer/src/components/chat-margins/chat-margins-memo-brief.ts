import type { Dispatch, SetStateAction } from 'react'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import type {
  ChatMarginBriefModelOption,
  ChatMarginGenerateBriefResult
} from './chat-margins-contracts'
import { generateChatMarginBrief, listChatMarginBriefModels } from './chat-margins-bridge'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import { extractFallbackTranscript } from './chat-margins-memo-notes'
import type { MemoRuntimeState, MemoSessionSlice } from './chat-margins-memo-state'

function patchSegmentSlice(
  setSlice: Dispatch<SetStateAction<MemoSessionSlice>>,
  segmentKey: string,
  patch: Partial<MemoSessionSlice>
): void {
  setSlice((prev) => (prev.segmentKey !== segmentKey ? prev : { ...prev, ...patch }))
}

export function loadMemoBriefModels({
  rt,
  storageKey,
  executionHostId,
  sessionId,
  force = false,
  setModels
}: {
  rt: MemoRuntimeState
  storageKey: string
  executionHostId: string
  sessionId: string
  force?: boolean
  setModels: Dispatch<SetStateAction<ChatMarginBriefModelOption[]>>
}): Promise<ChatMarginBriefModelOption[]> {
  if (rt.modelsKey === storageKey) {
    if (rt.modelsPromise) {
      return rt.modelsPromise
    }
    if (!force && rt.modelsLoaded) {
      return Promise.resolve(rt.models)
    }
  } else {
    rt.modelsKey = storageKey
    rt.models = []
    rt.modelsLoaded = false
  }
  const requestKey = storageKey
  const promise = listChatMarginBriefModels({ executionHostId, sessionId })
    .then((list) => {
      if (rt.modelsKey === requestKey) {
        rt.models = list
        rt.modelsLoaded = true
        rt.modelsPromise = null
        setModels(list)
      }
      return list
    })
    .catch(() => {
      if (rt.modelsKey === requestKey) {
        rt.modelsPromise = null
        rt.modelsLoaded = false
      }
      return []
    })
  rt.modelsPromise = promise
  return promise
}

export function runMemoBriefGeneration({
  rt,
  executionHostId,
  sessionId,
  preferredModelId,
  overrideModel,
  loadModels,
  readCopy,
  readMessages,
  setSlice
}: {
  rt: MemoRuntimeState
  executionHostId: string
  sessionId: string
  preferredModelId: string | null
  overrideModel?: ChatMarginBriefModelOption | null
  loadModels: (options?: { force?: boolean }) => Promise<ChatMarginBriefModelOption[]>
  readCopy: () => ChatMarginsCopy
  readMessages: () => readonly NativeChatMessage[]
  setSlice: Dispatch<SetStateAction<MemoSessionSlice>>
}): void {
  const epoch = rt.segmentEpoch
  const activeSegmentKey = rt.segmentKey
  patchSegmentSlice(setSlice, activeSegmentKey, { generating: true, briefError: null })

  const startRequest = (
    chosen: ChatMarginBriefModelOption | null
  ): Promise<ChatMarginGenerateBriefResult> | null =>
    rt.segmentEpoch !== epoch
      ? null
      : generateChatMarginBrief({
          executionHostId,
          sessionId,
          ...(chosen ? { agentId: chosen.agentId, model: chosen.model } : {}),
          language: readCopy().locale,
          fallbackTranscript: extractFallbackTranscript(readMessages())
        })

  const knownModel =
    overrideModel ??
    (preferredModelId ? (rt.models.find((item) => item.id === preferredModelId) ?? null) : null)

  const requestPromise: Promise<ChatMarginGenerateBriefResult | null> =
    preferredModelId && !knownModel
      ? loadModels({ force: true }).then((fetched) => {
          if (rt.segmentEpoch !== epoch) {
            return null
          }
          const resolved = fetched.find((item) => item.id === preferredModelId) ?? null
          if (!resolved) {
            patchSegmentSlice(setSlice, activeSegmentKey, {
              generating: false,
              briefError: readCopy().memoPreferredModelUnavailable
            })
            return null
          }
          return startRequest(resolved)
        })
      : Promise.resolve(startRequest(knownModel))

  void requestPromise
    .then((result) => {
      if (!result || rt.segmentEpoch !== epoch) {
        return
      }
      if (result.ok) {
        rt.brief = result.brief
        patchSegmentSlice(setSlice, activeSegmentKey, {
          brief: result.brief,
          generating: false,
          briefError: null
        })
        return
      }
      patchSegmentSlice(setSlice, activeSegmentKey, {
        generating: false,
        briefError: readCopy().briefErrorMessages[result.errorCode] ?? result.message
      })
    })
    .catch(() => {
      if (rt.segmentEpoch === epoch) {
        patchSegmentSlice(setSlice, activeSegmentKey, {
          generating: false,
          briefError: readCopy().briefErrorMessages.GENERATION_FAILED
        })
      }
    })
}
