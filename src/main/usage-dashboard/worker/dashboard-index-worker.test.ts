import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { USAGE_DASHBOARD_PROVIDERS } from '../../../shared/usage-dashboard/constants'
import type { UsageDashboardProviderId } from '../../../shared/usage-dashboard/types'
import { usageDashboardSyncReplySchema } from '../../../shared/usage-dashboard/sync-protocol'
import Database from '../../sqlite/sync-database'
import { discoverSources } from '../ingest/source-discovery'
import { ledgerFixture } from '../project/ledger-fixture'
import { DashboardIndexEngine } from './dashboard-index-engine'
import { DashboardIndexWorkerClient } from './dashboard-index-worker-client'
import {
  agyFixture,
  codexFixture,
  dashboardFixture,
  writeDashboardFixture
} from './dashboard-index-test-fixture'

it('recovers-publication-before-rescan-and-revokes-all-scope', async () => {
  const fixture = await dashboardFixture()
  const { service, userData, home, host } = fixture
  const nowMs = Date.parse('2026-12-15T12:00:00Z')
  const log = agyFixture(new Date(nowMs - 1000).toISOString())
  const managed = join(
    userData,
    'agy-sessions',
    'slot',
    'brain',
    'managed',
    '.system_generated',
    'logs',
    'transcript.jsonl'
  )
  const external = join(
    home,
    '.gemini',
    'antigravity-cli',
    'brain',
    'external',
    '.system_generated',
    'logs',
    'transcript.jsonl'
  )
  try {
    await writeDashboardFixture(managed, log)
    await writeDashboardFixture(external, log)
    const request = { range: '24h', provider: 'antigravity', nowMs }
    const orca = await service.query({ ...request, scope: 'orca' })
    expect(orca.totals.totalProcessedTokens).toBe(650)
    expect(service.getLatestPublication()?.blocks.every((block) => block.scope === 'orca')).toBe(
      true
    )
    expect((await service.query({ ...request, scope: 'all' })).totals.totalProcessedTokens).toBe(
      1300
    )
    const before = service.getLatestPublication()!
    expect(before.blocks).toHaveLength(10)
    await service.dispose()

    const paused = Promise.withResolvers<Awaited<ReturnType<typeof host.readCatalog>>>()
    const originalCatalog = host.readCatalog
    host.readCatalog = () => paused.promise
    const restarted = fixture.createService()
    await vi.waitFor(() => expect(restarted.getLatestPublication()).toEqual(before))
    const reconcile = restarted.reconcile()
    expect(restarted.getLatestPublication()).toEqual(before)
    const receipt = await restarted.sync({
      scopes: ['orca'],
      providers: ['antigravity'],
      action: 'verify',
      verifyId: 'same-id'
    })
    expect(receipt.job).toMatchObject({ id: 'same-id', state: 'queued' })
    expect(usageDashboardSyncReplySchema.parse(receipt)).toBeTruthy()
    paused.resolve(await originalCatalog())
    await reconcile
    await vi.waitFor(async () => {
      const receipt = await restarted.sync({
        scopes: ['orca'],
        providers: ['antigravity'],
        action: 'verify',
        verifyId: 'same-id'
      })
      expect(receipt.job).toMatchObject({ id: 'same-id', state: 'complete' })
    })
    const revoking = restarted.setAllScopeAdmitted(false)
    expect(restarted.getLatestPublication()?.blocks.every((block) => block.scope === 'orca')).toBe(
      true
    )
    await revoking
    expect((await restarted.query({ ...request, scope: 'orca' })).totals.totalProcessedTokens).toBe(
      650
    )
    expect(restarted.getLatestPublication()?.blocks).toHaveLength(5)
    await restarted.dispose()
    const db = new Database(join(userData, 'usage-dashboard', 'index-v2.sqlite'), {
      readonly: true
    })
    try {
      expect(
        db.prepare("SELECT COUNT(*) AS n FROM source WHERE provider='antigravity'").get()?.n
      ).toBe(1)
      expect(
        db.prepare("SELECT COUNT(*) AS n FROM published_block WHERE scope='all'").get()?.n
      ).toBe(0)
    } finally {
      db.close()
    }
    const restartedAgain = fixture.createService()
    await vi.waitFor(() => expect(restartedAgain.getLatestPublication()?.blocks).toHaveLength(5))
  } finally {
    await fixture.cleanup()
  }
})

describe('recovers-missing-blocks-commits-building-transition-and-preserves-clocks', () => {
  it('rebuilds an interrupted all admission on read', async () => {
    const fixture = await dashboardFixture()
    try {
      await fixture.service.reconcile()
      const orca = fixture.service.getLatestPublication()!
      expect(orca.blocks).toHaveLength(5)
      await fixture.service.dispose()
      const db = new Database(join(fixture.userData, 'usage-dashboard', 'index-v2.sqlite'))
      try {
        // Simulate the durable admission write before the next publication.
        db.exec("INSERT OR REPLACE INTO meta VALUES ('all_scope_admitted', '1')")
      } finally {
        db.close()
      }
      const restarted = fixture.createService()
      await vi.waitFor(() => expect(restarted.getLatestPublication()).toEqual(orca))
      const reply = await restarted.sync({
        scopes: ['orca', 'all'],
        providers: 'all',
        action: 'read'
      })
      expect(reply.state).toBe('building')
      expect(reply.manifest).toHaveLength(5)
      await vi.waitFor(() => {
        const blocks = restarted.getLatestPublication()?.blocks
        expect(blocks).toHaveLength(10)
        expect(blocks?.every((block) => block.coverage === 'complete')).toBe(true)
      })
    } finally {
      await fixture.cleanup()
    }
  })

  it('does not admit all on later Orca reads after a failed grant', async () => {
    const fixture = await dashboardFixture()
    try {
      await fixture.service.reconcile()
      const failed = vi
        .spyOn(DashboardIndexWorkerClient.prototype, 'request')
        .mockRejectedValueOnce(new Error('interrupted admission'))
      try {
        await expect(fixture.service.setAllScopeAdmitted(true)).rejects.toThrow(
          'interrupted admission'
        )
      } finally {
        failed.mockRestore()
      }
      await fixture.service.reconcile(['codex'])
      expect(fixture.service.getLatestPublication()?.blocks).toHaveLength(5)
      await fixture.service.setAllScopeAdmitted(true)
      expect(fixture.service.getLatestPublication()?.blocks).toHaveLength(10)
      await fixture.service.setAllScopeAdmitted(false)
      await fixture.service.setAllScopeAdmitted(true)
      expect(fixture.service.getLatestPublication()?.blocks).toHaveLength(10)
    } finally {
      await fixture.cleanup()
    }
  })

  it('publishes empty coverage and advances only checked clocks across restart and revocation', async () => {
    const fixture = ledgerFixture()
    const start = Date.parse('2026-12-15T12:00:00Z')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(start)
    try {
      const rootsSnapshot = {
        userDataPath: fixture.directory,
        home: join(fixture.directory, 'home'),
        environment: {},
        claudeProfileDirs: [],
        openCodeAccountDataDirs: []
      }
      const roots = await discoverSources(
        rootsSnapshot,
        'muse',
        false,
        new AbortController().signal
      )
      for (const root of roots) {
        fixture.ledger.updateRoot({
          rootId: root.rootId,
          provider: 'muse',
          status: 'complete',
          discoveryGen: 1,
          lastCompleteGen: 1
        })
      }
      let engine = new DashboardIndexEngine(fixture.ledger, () => {})
      const run = (
        providers: UsageDashboardProviderId[],
        offset: number,
        allScopeAdmitted = false
      ) =>
        engine.run({
          operation: 'reconcile',
          reason: 'test',
          rootsSnapshot,
          catalog: { repoIds: [], worktreesByRepo: [] },
          nowMs: start + offset,
          allScopeAdmitted,
          providers
        })
      const entry = (provider: UsageDashboardProviderId) =>
        engine.initial.snapshot?.publication.manifest.find(
          (entry) => entry.scope === 'orca' && entry.provider === provider
        )
      const lastReconciled = () => engine.initial.snapshot?.publication.lastReconciledMs
      await run(['codex'], 0)
      expect.soft(entry('muse')).toMatchObject({ coverage: 'building', observedAtMs: 0 })
      vi.setSystemTime(start + 1000)
      await run(['muse'], 1000)
      expect.soft(entry('muse')).toMatchObject({ coverage: 'complete', observedAtMs: start + 1000 })
      vi.setSystemTime(start + 2000)
      await run([...USAGE_DASHBOARD_PROVIDERS], 2000, true)
      const full = engine.initial.snapshot!
      expect
        .soft(full.publication.manifest.map((entry) => entry.observedAtMs))
        .toEqual(Array(10).fill(start + 2000))
      expect.soft(lastReconciled()).toBe(start + 2000)
      engine = new DashboardIndexEngine(fixture.ledger, () => {})
      vi.setSystemTime(start + 3000)
      await writeDashboardFixture(
        join(fixture.directory, 'codex-runtime-home', 'home', 'sessions', 'log.jsonl'),
        codexFixture('clock', fixture.directory, new Date(start).toISOString())
      )
      await run(['codex'], 3000, true)
      expect.soft(entry('codex')?.observedAtMs).toBe(start + 3000)
      expect.soft(entry('claude')?.observedAtMs).toBe(start + 2000)
      expect.soft(lastReconciled()).toBe(start + 2000)
      vi.setSystemTime(start + 4000)
      await engine.run({
        operation: 'verify',
        verifyId: 'clock',
        scopes: ['orca'],
        rootsSnapshot,
        catalog: { repoIds: [], worktreesByRepo: [] },
        nowMs: start + 4000,
        allScopeAdmitted: true,
        providers: ['codex']
      })
      expect.soft(entry('codex')?.observedAtMs).toBe(start + 4000)
      expect.soft(entry('claude')?.observedAtMs).toBe(start + 2000)
      expect.soft(lastReconciled()).toBe(start + 2000)
      vi.setSystemTime(start + 5000)
      await engine.run({ operation: 'revokeAll' })
      expect.soft(entry('codex')?.observedAtMs).toBe(start + 4000)
      expect.soft(entry('claude')?.observedAtMs).toBe(start + 2000)
      expect.soft(lastReconciled()).toBe(start + 2000)
      vi.setSystemTime(start + 6000)
      await run([...USAGE_DASHBOARD_PROVIDERS], 6000)
      expect
        .soft(engine.initial.snapshot?.publication.manifest.map((entry) => entry.observedAtMs))
        .toEqual(Array(5).fill(start + 6000))
      expect.soft(lastReconciled()).toBe(start + 6000)
    } finally {
      vi.useRealTimers()
      fixture.close()
    }
  })
})
