import type { UsageDashboardProviderId } from '../../../shared/usage-dashboard/types'
import type {
  UsageDashboardSyncReply,
  UsageDashboardSyncRequest,
  UsageDashboardManifestEntry
} from '../../../shared/usage-dashboard/sync-types'
import type { LedgerPublicationSnapshot } from '../ledger/ledger-publication-store'

export function buildSyncReply(
  request: UsageDashboardSyncRequest,
  snapshot: LedgerPublicationSnapshot | null,
  manifest: UsageDashboardManifestEntry[],
  providers: UsageDashboardProviderId[],
  missingProviders: UsageDashboardProviderId[],
  reset: boolean,
  allScopeAdmitted: boolean,
  unavailable: boolean,
  job: UsageDashboardSyncReply['job']
): UsageDashboardSyncReply {
  const now = request.targetCutMs ?? Date.now()
  const publication = snapshot?.publication ?? {
    epoch: 'building',
    revision: 0,
    asOfMs: now,
    indexedAtMs: 0,
    lastReconciledMs: 0,
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    calendarVersion: 1,
    pricingVersion: 1,
    attributionVersion: 1,
    manifest: []
  }
  const known = request.known?.epoch === publication.epoch ? request.known : undefined
  const matches = (
    a: { scope: string; provider: string },
    b: { scope: string; provider: string }
  ) => a.scope === b.scope && a.provider === b.provider
  const replace = (snapshot?.blocks ?? []).filter(
    (block) =>
      manifest.some((entry) => matches(block, entry)) &&
      !known?.blocks.some((entry) => matches(entry, block) && entry.version === block.version)
  )
  const remove = (request.known?.blocks ?? [])
    .filter(
      (key) =>
        (key.scope === 'all' && !allScopeAdmitted) ||
        (snapshot &&
          request.scopes.includes(key.scope) &&
          providers.includes(key.provider) &&
          !manifest.some((entry) => matches(entry, key)))
    )
    .map(({ scope, provider }) => ({ scope, provider }))
  return {
    ...publication,
    manifest,
    schema: 2,
    state: reset
      ? 'reset'
      : missingProviders.length
        ? !snapshot && unavailable
          ? 'partial'
          : 'building'
        : manifest.some((entry) => entry.coverage !== 'complete')
          ? 'partial'
          : !known
            ? 'reset'
            : replace.length || remove.length
              ? 'patch'
              : 'unchanged',
    replace,
    remove,
    job
  }
}
