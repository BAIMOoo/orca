// Tracks explicit manual title regeneration beyond menu unmount until terminal outcome or timeout.

import { toast } from 'sonner'
import type { Translate } from '@/i18n/use-translate'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { RuntimeClientTarget as Target } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  showManualConversationNameOutcomeToast,
  type ManualRegenerationTerminalEvent
} from './manual-conversation-name-outcome-feedback'
import { regenerateStructuredAgentSessionName } from './structured-agent-session-name-regeneration'

const NOOP = (): void => {}
export const REGENERATE_TITLE_OUTCOME_TIMEOUT_MS = 65_000

export type RequestChatTitleRegenerationOptions = {
  onAccepted?: () => void
  onTerminal?: (event: ManualRegenerationTerminalEvent) => void
  timeoutMs?: number
}

const [inFlight, listeners] = [new Map<string, () => void>(), new Set<() => void>()]
const keyOf = (t: Target, id: string) => `${getRuntimeTargetHostId(t)}\0${id}`
const notify = () => listeners.forEach((l) => l())

export const isChatTitleRegenerateInFlight = (t: Target | null, id: string | null | undefined) =>
  Boolean(t && id && inFlight.has(keyOf(t, id)))

export const subscribeChatTitleRegenerateInFlight = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

export function resetChatTitleRegenerateInFlightForTests(): void {
  for (const clear of inFlight.values()) {
    clear()
  }
}

export function showRegenerateTitleInProgressToast(t: Translate): void {
  toast.info(
    t(
      'minimalSidebar.regenerateTitleInProgress',
      'Title regeneration is already in progress. Please wait.'
    )
  )
}

export function showRegenerateTitleUnavailableToast(t: Translate): void {
  toast.info(t('minimalSidebar.regenerateTitleUnavailable', "Couldn't request title regeneration"))
}

function beginInFlight(target: Target, id: string, options?: RequestChatTitleRegenerationOptions) {
  const key = keyOf(target, id)
  if (inFlight.has(key)) {
    return null
  }
  const feed = getStructuredAgentSessionStatusFeed(target)
  const baselineOutcomeSeq = feed.getManualNamingOutcome?.(id)?.seq ?? 0
  const baselineNote = feed.getNamingSnapshot().get(id)
  const baselineTitle = baselineNote?.conversationName ?? null
  const baselineErrorAt = baselineNote?.namingError?.failedAt ?? null
  let [rpcDone, rpcAccepted, sawActive, settled, release, unsub] = [
    false,
    false,
    false,
    false,
    NOOP,
    NOOP
  ]
  let pendingTerminal: ManualRegenerationTerminalEvent | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const clear = () => {
    if (inFlight.get(key) === clear) {
      inFlight.delete(key)
      clearTimeout(timer)
      unsub()
      release()
      notify()
    }
  }
  const finishTerminal = (event: ManualRegenerationTerminalEvent) => {
    if (settled) {
      return
    }
    settled = true
    clear()
    options?.onTerminal?.(event)
  }
  const detectTerminal = (): ManualRegenerationTerminalEvent | null => {
    const outcome = feed.getManualNamingOutcome?.(id) ?? null
    if (outcome && outcome.seq > baselineOutcomeSeq) {
      return { kind: 'host-outcome', outcome }
    }
    const active = feed.getNamingActive(id)
    if (active === true) {
      sawActive = true
    }
    const supportsOutcomes = feed.supportsManualNamingOutcomes
      ? feed.supportsManualNamingOutcomes()
      : false
    if (supportsOutcomes !== false) {
      return null
    }
    const note = feed.getNamingSnapshot().get(id)
    const nextError = note?.namingError
    if (nextError && nextError.failedAt !== baselineErrorAt) {
      return {
        kind: 'legacy-failed',
        reason: nextError.messageCode === 'timedOut' ? 'timeout' : 'generation-error'
      }
    }
    const nextTitle = note?.conversationName ?? null
    if (
      nextTitle !== null &&
      nextTitle !== baselineTitle &&
      note?.conversationNameSource !== 'user'
    ) {
      return { kind: 'legacy-updated' }
    }
    return sawActive && active === false ? { kind: 'legacy-completed' } : null
  }
  inFlight.set(key, clear)
  release = feed.activate()
  unsub = feed.subscribeSession(id, () => {
    const terminal = detectTerminal()
    if (!terminal) {
      return
    }
    if (rpcDone && rpcAccepted) {
      finishTerminal(terminal)
    } else if (!rpcDone) {
      pendingTerminal = terminal
    }
  })
  notify()
  return (accepted: boolean) => {
    if (rpcDone || inFlight.get(key) !== clear) {
      return
    }
    rpcDone = true
    rpcAccepted = accepted
    if (!accepted) {
      clear()
      return
    }
    options?.onAccepted?.()
    const terminal = pendingTerminal ?? detectTerminal()
    if (terminal) {
      finishTerminal(terminal)
      return
    }
    // Wait up to the host generation bound so menu close never drops or prematurely clears feedback.
    timer = setTimeout(
      () => finishTerminal({ kind: 'timeout' }),
      options?.timeoutMs ?? REGENERATE_TITLE_OUTCOME_TIMEOUT_MS
    )
  }
}

export async function requestChatTitleRegeneration(
  target: Target,
  id: string,
  options?: RequestChatTitleRegenerationOptions
) {
  if (getStructuredAgentSessionStatusFeed(target).getNamingActive(id) === true) {
    return null
  }
  const finish = beginInFlight(target, id, options)
  if (!finish) {
    return null
  }
  const ok = await regenerateStructuredAgentSessionName(target, id).catch(() => false)
  finish(ok)
  return ok
}

export async function regenerateChatTitle(target: Target, id: string, t: Translate) {
  const ok = await requestChatTitleRegeneration(target, id, {
    onAccepted: () =>
      toast.info(t('minimalSidebar.regenerateTitleRequested', 'Title regeneration requested')),
    onTerminal: (event) => showManualConversationNameOutcomeToast(event, t)
  })
  if (ok === null) {
    showRegenerateTitleInProgressToast(t)
    return false
  }
  if (!ok) {
    showRegenerateTitleUnavailableToast(t)
  }
  return ok
}
