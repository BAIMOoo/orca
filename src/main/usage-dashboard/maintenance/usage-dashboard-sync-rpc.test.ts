import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { usageDashboardSyncReplySchema } from '../../../shared/usage-dashboard/sync-protocol'
import type {
  UsageDashboardSyncReply,
  UsageDashboardSyncRequest
} from '../../../shared/usage-dashboard/sync-types'
import { USAGE_DASHBOARD_SYNC_V2_CAPABILITY } from '../../../shared/remote-runtime/protocol/host-runtime-capabilities'
import { createUsageService } from '../../backend/usage-service'
import { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { RpcDispatcher } from '../../runtime/rpc/dispatcher'
import { USAGE_ANALYTICS_METHODS } from '../../runtime/rpc/methods/host-management/usage-analytics'
import * as sqlite from '../../sqlite/sync-database'
import {
  provideHostUsageAnalytics,
  provideHostUsageDashboardSync
} from '../../usage/host-usage-analytics'
import {
  codexFixture,
  dashboardFixture,
  writeDashboardFixture
} from '../worker/dashboard-index-test-fixture'
import { DashboardSyncPages } from './dashboard-sync-pages'

const request: UsageDashboardSyncRequest = { scopes: ['orca'], providers: 'all', action: 'read' }
const known = (reply: UsageDashboardSyncReply) => ({
  epoch: reply.epoch,
  revision: reply.revision,
  blocks: reply.manifest.map(({ scope, provider, version }) => ({ scope, provider, version }))
})
const dispatch = (runtime: OrcaRuntimeService) => {
  const dispatcher = new RpcDispatcher({ runtime, methods: USAGE_ANALYTICS_METHODS })
  return (method: string, params: unknown, deviceId = 'device-a') =>
    dispatcher.dispatch(
      { id: 'request', authToken: 'local', method, params },
      {
        caller: { kind: 'paired-device', deviceId }
      }
    )
}

afterEach(() => vi.restoreAllMocks())

it('sync-rpc-unchanged-patch-and-pagination', async () => {
  const fixture = await dashboardFixture()
  const call = dispatch(new OrcaRuntimeService(null))
  const sync = async (params: UsageDashboardSyncRequest) => {
    const reply = await call('usageDashboard.sync', params)
    if (!reply.ok) {
      throw new Error(JSON.stringify(reply.error))
    }
    return usageDashboardSyncReplySchema.parse(reply.result)
  }
  try {
    await fixture.service.reconcile()
    provideHostUsageDashboardSync((params, caller) => fixture.service.sync(params, caller))
    const first = await sync(request)
    expect(first.state).toBe('reset')
    expect(first.replace).toHaveLength(5)
    const unchanged = await sync({ ...request, known: known(first) })
    expect(unchanged).toMatchObject({ state: 'unchanged', replace: [], remove: [] })
    const path = join(fixture.userData, 'codex-runtime-home', 'home', 'sessions', 'new.jsonl')
    await writeDashboardFixture(
      path,
      codexFixture('new', fixture.home, new Date(first.asOfMs - 1000).toISOString())
    )
    await fixture.service.reconcile(['codex'])
    const patch = await sync({ ...request, known: known(first) })
    expect(patch.state).toBe('patch')
    expect(patch.replace.map((block) => block.provider)).toEqual(['codex'])
    expect(patch.replace[0].windows['24h'].providerSummary.totalProcessedTokens).toBe(1200)
    await fixture.service.dispose()

    const paged = fixture.createService(new DashboardSyncPages(20 * 1024, 384 * 1024))
    provideHostUsageDashboardSync((params, caller) => paged.sync(params, caller))
    const expected = await paged.sync({ ...request, providers: ['codex'] })
    let page = await sync(request)
    const epoch = page.epoch
    const revision = page.revision
    const blocks = [...page.replace]
    expect(page.nextPage).toBeTruthy()
    // Publishing newer data between pages must not change the pinned snapshot.
    await writeDashboardFixture(
      path,
      codexFixture('new', fixture.home, new Date(first.asOfMs - 1000).toISOString(), 2000)
    )
    await paged.reconcile(['codex'])
    while (page.nextPage) {
      expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(20 * 1024)
      page = await sync({ ...request, pageToken: page.nextPage })
      expect(page).toMatchObject({ epoch, revision })
      blocks.push(...page.replace)
    }
    expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThanOrEqual(20 * 1024)
    expect(blocks).toHaveLength(5)
    expect(blocks.find((block) => block.provider === 'codex')).toEqual(expected.replace[0])
  } finally {
    await fixture.cleanup()
  }
})

it('handles-stale-pagetoken-and-preserves-v1-contracts', async () => {
  const fixture = await dashboardFixture()
  const legacy = createUsageService(fixture.host)
  const runtime = new OrcaRuntimeService(null)
  const call = dispatch(runtime)
  let clock = 1000
  try {
    await fixture.service.reconcile()
    await fixture.service.dispose()
    const paged = fixture.createService(new DashboardSyncPages(20 * 1024, 384 * 1024, () => clock))
    provideHostUsageDashboardSync((params, caller) => paged.sync(params, caller))
    provideHostUsageAnalytics((params) => legacy.invoke(params.method, params.params, false))
    const first = await call('usageDashboard.sync', request)
    if (!first.ok) {
      throw new Error(JSON.stringify(first.error))
    }
    const token = usageDashboardSyncReplySchema.parse(first.result).nextPage
    expect(token).toBeTruthy()
    for (const [params, caller] of [
      [{ ...request, pageToken: 'unknown' }, 'device-a'],
      [{ ...request, pageToken: token, providers: ['codex'] }, 'device-a'],
      [{ ...request, pageToken: token }, 'device-b']
    ] as const) {
      const reply = await call('usageDashboard.sync', params, caller)
      expect(reply).toMatchObject({ ok: true, result: { state: 'reset' } })
    }
    clock += 60_001
    expect(await call('usageDashboard.sync', { ...request, pageToken: token })).toMatchObject({
      ok: true,
      result: { state: 'reset' }
    })
    expect(await call('usageDashboard.sync', { ...request, extra: true })).toMatchObject({
      ok: false
    })
    expect(
      await call('usageDashboard.query', { scope: 'orca', range: '24h', extra: true })
    ).toMatchObject({ ok: false })
    expect(
      await call('usage.call', { method: 'usageDashboard.sync', params: request })
    ).toMatchObject({ ok: false })
    const availability = vi.spyOn(sqlite, 'isSqliteAvailable').mockReturnValue(false)
    expect(runtime.getStatus().capabilities).not.toContain(USAGE_DASHBOARD_SYNC_V2_CAPABILITY)
    availability.mockReturnValue(true)
    expect(runtime.getStatus().capabilities).toContain(USAGE_DASHBOARD_SYNC_V2_CAPABILITY)
  } finally {
    await legacy.stop()
    await fixture.cleanup()
  }
})
