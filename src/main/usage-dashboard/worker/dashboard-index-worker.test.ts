import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { usageDashboardSyncReplySchema } from '../../../shared/usage-dashboard/sync-protocol'
import Database from '../../sqlite/sync-database'
import { agyFixture, dashboardFixture, writeDashboardFixture } from './dashboard-index-test-fixture'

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
