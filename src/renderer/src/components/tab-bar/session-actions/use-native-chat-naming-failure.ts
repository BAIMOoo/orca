import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import {
  isChatTitleRegenerateInFlight,
  requestChatTitleRegeneration,
  subscribeChatTitleRegenerateInFlight
} from '@/components/minimal-sidebar/minimal-sidebar-regenerate-title'
import type { StructuredChatTabNamingFailure } from '@/runtime/native-chat/naming/structured-conversation-name'
import { structuredAgentSessionTargetForHost } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useStructuredAgentSessionHostCapabilityState } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import { STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY } from '../../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
import { nativeChatNamingErrorText } from './native-chat-naming-failure-copy'
import { recomputeOn } from '@/lib/recompute-on'

const noSubscription = () => () => {}

export type NativeChatNamingFailureControls = {
  message: string
  /** The host that named the chat; null when its owner is unknown. */
  executionHostId: string | null
  /** Known before the card opens: the host check starts when the failure arrives. */
  canRegenerate: boolean
  regenerating: boolean
  regenerate: () => void
  dialogOpen: boolean
  setDialogOpen: (open: boolean) => void
  readFullOutput: () => Promise<string | null>
}

/** What a chat tab offers for its failed name: the error, its dialog, and Regenerate name. */
export function useNativeChatNamingFailure(
  failure: StructuredChatTabNamingFailure | null | undefined
): NativeChatNamingFailureControls | null {
  const executionHostId = failure?.executionHostId ?? null
  const sessionId = failure?.sessionId
  const failedAt = failure?.error.failedAt
  const [dialogOpen, setDialogOpen] = useState(false)
  const failing = failure !== null && failure !== undefined
  const target = useMemo(
    () => (failing ? structuredAgentSessionTargetForHost(executionHostId) : null),
    [executionHostId, failing]
  )
  const support = useStructuredAgentSessionHostCapabilityState(
    target,
    STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY
  )
  const feed = useMemo(
    () => (target ? getStructuredAgentSessionStatusFeed(target) : null),
    [target]
  )
  useEffect(() => feed?.activate(), [feed])
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!target || !sessionId) {
        return noSubscription()
      }
      const offFeed = feed ? feed.subscribeSession(sessionId, listener) : noSubscription()
      const offInFlight = subscribeChatTitleRegenerateInFlight(listener)
      return () => (offFeed(), offInFlight())
    },
    [feed, target, sessionId]
  )
  const regenerating = useSyncExternalStore(
    subscribe,
    () =>
      Boolean(
        sessionId &&
        (feed?.getNamingActive(sessionId) === true ||
          isChatTitleRegenerateInFlight(target, sessionId))
      ),
    () => false
  )
  const regenerate = useCallback(() => {
    if (target && sessionId && support === 'supported') {
      void requestChatTitleRegeneration(target, sessionId)
    }
  }, [target, support, sessionId])
  // A new diagnostic must reload output even when its message is unchanged.
  const readFullOutput = useMemo(
    () =>
      recomputeOn([failedAt], () => async (): Promise<string | null> => {
        // The full output never leaves the host that ran the agent; a paired one shows the message.
        const local = structuredAgentSessionTargetForHost(executionHostId)?.kind === 'local'
        return local && sessionId
          ? window.api.nativeChat.getConversationNameFailureOutput(sessionId)
          : null
      }),
    [executionHostId, sessionId, failedAt]
  )
  if (!failure) {
    return null
  }
  return {
    message: nativeChatNamingErrorText(failure.error),
    executionHostId,
    canRegenerate: support === 'supported',
    regenerating,
    regenerate,
    dialogOpen,
    setDialogOpen,
    readFullOutput
  }
}
