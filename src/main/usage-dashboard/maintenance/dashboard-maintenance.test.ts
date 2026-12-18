import { expect, it, vi } from 'vitest'
import { join } from 'node:path'
import { USAGE_DASHBOARD_PROVIDERS } from '../../../shared/usage-dashboard/constants'
import { UsageDashboardLedger } from '../ledger/ledger-store'
import { publishUsageDashboard } from '../project/block-publisher'
import { ledgerFixture } from '../project/ledger-fixture'
import { DashboardIndexEngine } from '../worker/dashboard-index-engine'
import { meta } from '../ledger/ledger-sql'
import { publicationDirtyWatermark } from '../ledger/ledger-dirty-store'
import { reconcileProvider } from '../ingest/reconcile-sources'
import {
  codexFixture,
  writeDashboardFixture,
  dashboardFixture
} from '../worker/dashboard-index-test-fixture'
import { DashboardMaintenance } from './dashboard-maintenance'
import { publicationNeedsProjection } from './publication-boundary'

it('coalesces-hints-handles-cold-ready-and-boundary-rollover', async () => {
  const batches: string[][] = []
  const maintenance = new DashboardMaintenance(async (providers) => {
    batches.push(providers)
  })
  vi.useFakeTimers()
  try {
    maintenance.maintain(['codex', 'claude'])
    for (let index = 0; index < 10; index++) {
      maintenance.hint('codex')
      maintenance.hint('claude')
      await vi.advanceTimersByTimeAsync(100)
    }
    await vi.advanceTimersByTimeAsync(3000)
    expect(batches).toEqual([
      ['codex', 'claude'],
      ['codex', 'claude']
    ])
    maintenance.hint('codex')
    maintenance.dispose()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    maintenance.dispose()
    vi.useRealTimers()
  }

  const fixture = await dashboardFixture()
  try {
    await fixture.service.dispose()
    const ledger = UsageDashboardLedger.open(fixture.userData)
    const cut = Date.parse('2020-01-01T12:00:00Z')
    const old = (() => {
      try {
        const targets = USAGE_DASHBOARD_PROVIDERS.map((provider) => ({
          scope: 'orca' as const,
          provider,
          coverage: 'complete' as const,
          observedAtMs: cut,
          diagnostics: {
            zstFilesScanned: provider === 'codex' ? 3 : 0,
            zstFilesSkipped: 0,
            corruptFilesSkipped: 0,
            scanDurationMs: 41
          }
        }))
        const first = publishUsageDashboard(ledger.db, {
          nowMs: cut,
          indexedAtMs: cut,
          lastReconciledMs: cut,
          targets
        })
        const next = publishUsageDashboard(ledger.db, {
          nowMs: cut,
          indexedAtMs: cut,
          lastReconciledMs: cut,
          targets: targets.map((target) => ({
            ...target,
            diagnostics: { ...target.diagnostics, zstFilesScanned: 0, scanDurationMs: 0 }
          }))
        })
        expect(next.blocks.map((block) => block.version)).toEqual(
          first.blocks.map((block) => block.version)
        )
        return next
      } finally {
        ledger.close()
      }
    })()
    expect(publicationNeedsProjection(old, cut, cut)).toBe(true)
    let scans = 0
    fixture.host.readCatalog = async () => {
      scans++
      return { repoIds: [], worktreesByRepo: [] }
    }
    const restarted = fixture.createService()
    const first = await restarted.sync({ scopes: ['orca'], providers: 'all', action: 'read' })
    expect(first).toMatchObject({
      epoch: old.publication.epoch,
      revision: old.publication.revision,
      asOfMs: cut
    })
    expect(first.state).toBe('reset')
    expect(scans).toBe(0)
    await vi.waitFor(() => {
      expect(restarted.getLatestPublication()?.publication.asOfMs).toBeGreaterThan(cut)
    })
    expect(scans).toBe(0)
  } finally {
    await fixture.cleanup()
  }
})

it('retries a preempted catalog and skips duplicate aliases on unchanged input', async () => {
  const fixture = ledgerFixture()
  const home = join(fixture.directory, 'home')
  const managedHome = join(fixture.directory, 'codex-runtime-home', 'home')
  const rootsSnapshot = {
    userDataPath: fixture.directory,
    home,
    environment: { CODEX_HOME: managedHome },
    claudeProfileDirs: [],
    openCodeAccountDataDirs: []
  }
  const nowMs = Date.parse('2020-01-01T12:00:00Z')
  vi.useFakeTimers({ toFake: ['Date'], now: nowMs })
  try {
    await writeDashboardFixture(
      join(managedHome, 'sessions', 'log.jsonl'),
      codexFixture('alias', home, new Date(nowMs).toISOString())
    )
    let engine = new DashboardIndexEngine(
      fixture.ledger,
      () => {},
      () => engine.interrupt()
    )
    const run = () =>
      engine.run({
        operation: 'reconcile',
        reason: 'catalog',
        providers: ['codex', 'claude'],
        allScopeAdmitted: false,
        nowMs,
        rootsSnapshot,
        catalog: { repoIds: [], worktreesByRepo: [] }
      })
    await expect(run()).rejects.toThrow()
    expect(meta(fixture.db, 'catalog_fingerprint')).toBe('')
    engine = new DashboardIndexEngine(fixture.ledger, () => {})
    await run()
    expect(meta(fixture.db, 'catalog_fingerprint')).not.toBe('')
    expect(publicationDirtyWatermark(fixture.db)).toBe(0)
    const repeated = await reconcileProvider(
      fixture.ledger,
      rootsSnapshot,
      'codex',
      false,
      () => null,
      false,
      new AbortController().signal
    )
    expect(repeated.parsedBytes).toBe(0)
    expect(publicationDirtyWatermark(fixture.db)).toBe(0)
  } finally {
    vi.useRealTimers()
    fixture.close()
  }
})
