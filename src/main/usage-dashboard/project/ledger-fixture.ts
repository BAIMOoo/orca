import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  UsageDashboardProviderId,
  UsageDashboardScope
} from '../../../shared/usage-dashboard/types'
import { USAGE_DASHBOARD_PROVIDERS } from '../../../shared/usage-dashboard/constants'
import type { DashboardEvent } from '../usage-dashboard-aggregator'
import { toUsageEvent, type UsageEvent } from '../usage-dashboard-event'
import { UsageDashboardLedger } from '../ledger/ledger-store'
import type { LedgerSource } from '../ledger/ledger-source-store'
import type { ReportBlockTarget } from './report-block-projector'

export const diagnostics = {
  zstFilesScanned: 0,
  zstFilesSkipped: 0,
  corruptFilesSkipped: 0,
  scanDurationMs: 0
}

export function ledgerFixture() {
  const directory = mkdtempSync(join(tmpdir(), 'orca-usage-ledger-'))
  const ledger = UsageDashboardLedger.open(directory)
  return {
    directory,
    ledger,
    db: ledger.db,
    close() {
      ledger.close()
      rmSync(directory, { recursive: true, force: true })
    }
  }
}

export function source(
  provider: UsageDashboardProviderId,
  physicalKey: string,
  managed = true,
  sourceRank = 0
): LedgerSource {
  return {
    provider,
    physicalKey,
    fileGen: 1,
    size: 1024,
    mtimeNs: 1234567890123456789n,
    ctimeNs: 1234567890123456789n,
    byteOffset: 1024,
    managed,
    sourceRank,
    status: 'ready',
    corrupt: false,
    updatedAtMs: 1
  }
}

export function event(
  provider: UsageDashboardProviderId,
  key: string,
  timestampMs: number,
  model: string | null,
  counts: Partial<UsageEvent> = {},
  sessionId = key,
  cwd: string | null = null
): DashboardEvent {
  const parsed = toUsageEvent(
    {
      timestamp: new Date(timestampMs).toISOString(),
      sessionId,
      model,
      cwd
    },
    key,
    { uncachedInputTokens: 10, ...counts }
  )
  if (!parsed) {
    throw new Error('Invalid fixture event')
  }
  return { ...parsed, provider }
}

export function writeEvents(
  ledger: UsageDashboardLedger,
  info: LedgerSource,
  events: UsageEvent[]
): number {
  return ledger.replaceSource({
    source: info,
    candidates: events.map((event, ordinal) => ({ event, ordinal, subIndex: 0 })),
    resolveOrca: () => null
  })
}

export function targets(scopes: UsageDashboardScope[] = ['orca', 'all']): ReportBlockTarget[] {
  return scopes.flatMap((scope) =>
    USAGE_DASHBOARD_PROVIDERS.map((provider) => ({
      scope,
      provider,
      diagnostics,
      coverage: 'complete'
    }))
  )
}
