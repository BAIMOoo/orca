// Wire-safe manual regenerateName outcomes; fixed reason enums only, never prompts or titles.

export const ANTIGRAVITY_NAMING_DENIAL_REASONS = [
  'unsupported-home',
  'non-personal-auth-method',
  'sign-in-selector-stripped',
  'non-personal-google-account',
  'file-gateway-configured',
  'keyring-fallback-marker',
  'credentials-absent',
  'credentials-locked'
] as const

export type AntigravityNamingDenialReason = (typeof ANTIGRAVITY_NAMING_DENIAL_REASONS)[number]

export type ManualConversationNameAdmissionReason =
  | `admission-denied:${AntigravityNamingDenialReason}`
  | 'admission-denied:unknown'

export const MANUAL_CONVERSATION_NAME_SKIP_REASONS = [
  'no-first-prompt',
  'not-current',
  'protected',
  'opt-in-disabled',
  'unsupported-agent',
  'remote-or-wsl-host',
  'route-unavailable',
  'admission-denied:unsupported-home',
  'admission-denied:non-personal-auth-method',
  'admission-denied:sign-in-selector-stripped',
  'admission-denied:non-personal-google-account',
  'admission-denied:file-gateway-configured',
  'admission-denied:keyring-fallback-marker',
  'admission-denied:credentials-absent',
  'admission-denied:credentials-locked',
  'admission-denied:unknown',
  'launch-command-missing',
  'no-text-task-home',
  'launch-gate-rejected',
  'stale-or-cancelled',
  'cas-superseded'
] as const

export type ManualConversationNameSkipReason =
  (typeof MANUAL_CONVERSATION_NAME_SKIP_REASONS)[number]

export const MANUAL_CONVERSATION_NAME_FAILURE_REASONS = [
  'empty-or-sanitized',
  'timeout',
  'generation-error'
] as const

export type ManualConversationNameFailureReason =
  (typeof MANUAL_CONVERSATION_NAME_FAILURE_REASONS)[number]

export const MANUAL_CONVERSATION_NAME_REASONS = [
  'same-title',
  ...MANUAL_CONVERSATION_NAME_SKIP_REASONS,
  ...MANUAL_CONVERSATION_NAME_FAILURE_REASONS
] as const

export type ManualConversationNameReason = (typeof MANUAL_CONVERSATION_NAME_REASONS)[number]

export const MANUAL_CONVERSATION_NAME_OUTCOME_KINDS = [
  'updated',
  'unchanged',
  'skipped',
  'failed'
] as const

export type ManualConversationNameOutcomeKind =
  (typeof MANUAL_CONVERSATION_NAME_OUTCOME_KINDS)[number]

export type ManualConversationNameRoute = 'native-acp' | 'recipe-cli' | 'none'

export type ManualConversationNameStage = 'accepted' | 'started' | 'completed'

export type ManualConversationNameOutcome = {
  seq: number
  kind: ManualConversationNameOutcomeKind
  reason?: ManualConversationNameReason
  at: number
}

const SAFE_OUTCOME_KINDS = new Set<string>(MANUAL_CONVERSATION_NAME_OUTCOME_KINDS)
const SAFE_REASONS = new Set<string>(MANUAL_CONVERSATION_NAME_REASONS)
const MAX_OUTCOME_ENTRIES = 256

export function isManualConversationNameOutcomeKind(
  value: unknown
): value is ManualConversationNameOutcomeKind {
  return typeof value === 'string' && SAFE_OUTCOME_KINDS.has(value)
}

export function isSafeManualConversationNameReason(
  value: unknown
): value is ManualConversationNameReason {
  return typeof value === 'string' && SAFE_REASONS.has(value)
}

export function readManualConversationNameOutcome(
  value: unknown
): ManualConversationNameOutcome | null {
  if (typeof value !== 'object' || value === null) {
    return null
  }
  const seq = 'seq' in value ? value.seq : undefined
  const kind = 'kind' in value ? value.kind : undefined
  const at = 'at' in value ? value.at : undefined
  const reason = 'reason' in value ? value.reason : undefined
  if (
    typeof seq !== 'number' ||
    !Number.isSafeInteger(seq) ||
    seq <= 0 ||
    !isManualConversationNameOutcomeKind(kind) ||
    typeof at !== 'number' ||
    !Number.isFinite(at)
  ) {
    return null
  }
  if (reason !== undefined && !isSafeManualConversationNameReason(reason)) {
    return null
  }
  return {
    seq,
    kind,
    ...(reason !== undefined ? { reason } : {}),
    at
  }
}

function sameOutcome(
  a: ManualConversationNameOutcome | undefined,
  b: ManualConversationNameOutcome
): boolean {
  return (
    a !== undefined &&
    a.seq === b.seq &&
    a.kind === b.kind &&
    a.reason === b.reason &&
    a.at === b.at
  )
}

/** Merges validated host manual-naming outcomes in place; returns sessionIds whose outcome changed. */
export function applyManualConversationNameOutcomes(
  outcomes: Map<string, ManualConversationNameOutcome>,
  raw: unknown
): string[] {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return []
  }
  const touched: string[] = []
  for (const [sessionId, entry] of Object.entries(raw)) {
    if (!sessionId) {
      continue
    }
    const parsed = readManualConversationNameOutcome(entry)
    if (!parsed) {
      continue
    }
    const previous = outcomes.get(sessionId)
    if (previous && parsed.seq < previous.seq) {
      continue
    }
    if (sameOutcome(previous, parsed)) {
      continue
    }
    outcomes.delete(sessionId)
    outcomes.set(sessionId, parsed)
    touched.push(sessionId)
  }
  for (const oldest of outcomes.keys()) {
    if (outcomes.size <= MAX_OUTCOME_ENTRIES) {
      break
    }
    outcomes.delete(oldest)
  }
  return touched
}

export type ManualConversationNameOutcomeFeedState = {
  applySnapshot: (raw: unknown, hasNamingActive: boolean, touched: Set<string>) => boolean
  get: (sessionId: string) => ManualConversationNameOutcome | null
  isSupported: () => boolean | null
  remove: (sessionId: string) => void
  clear: () => void
}

/** Tracks per-session outcomes and whether the host's naming snapshots carry `manualNamingOutcomes`. */
export function createManualConversationNameOutcomeFeedState(): ManualConversationNameOutcomeFeedState {
  const outcomes = new Map<string, ManualConversationNameOutcome>()
  let supported: boolean | null = null
  return {
    applySnapshot(raw, hasNamingActive, touched) {
      let supportChanged = false
      if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
        if (supported !== true) {
          supported = true
          supportChanged = true
        }
      } else if (hasNamingActive && supported === null) {
        supported = false
        supportChanged = true
      }
      applyManualConversationNameOutcomes(outcomes, raw).forEach((id) => touched.add(id))
      return supportChanged
    },
    get: (sessionId) => outcomes.get(sessionId) ?? null,
    isSupported: () => supported,
    remove: (sessionId) => {
      outcomes.delete(sessionId)
    },
    clear: () => {
      outcomes.clear()
      supported = null
    }
  }
}
