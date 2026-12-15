const initialCounts = {
  freshEligible: 0,
  seedWritten: 0,
  gateAllowed: 0,
  gateBlocked: 0,
  launchAdmitted: 0,
  launchRejected: 0,
  generated: 0,
  emptyOrSanitized: 0,
  failed: 0,
  cancelled: 0,
  casApplied: 0,
  casSuperseded: 0,
  providerAdopted: 0,
  providerIgnored: 0
}

type NamingStage = keyof typeof initialCounts

const counts = {
  antigravity: { ...initialCounts },
  codex: { ...initialCounts },
  other: { ...initialCounts }
}

// Follow the session's provider across stages, including recipes that use a different agent.
export function recordStructuredChatNamingStage(provider: unknown, stage: NamingStage): void {
  if (typeof stage !== 'string' || !Object.hasOwn(initialCounts, stage)) {
    return
  }
  const channel = provider === 'antigravity' || provider === 'codex' ? provider : 'other'
  counts[channel][stage] += 1
}

export function readStructuredChatNamingTelemetry() {
  return Object.freeze({
    antigravity: Object.freeze({ ...counts.antigravity }),
    codex: Object.freeze({ ...counts.codex }),
    other: Object.freeze({ ...counts.other })
  })
}

export function resetStructuredChatNamingTelemetryForTests(): void {
  for (const channel of Object.values(counts)) {
    Object.assign(channel, initialCounts)
  }
}
