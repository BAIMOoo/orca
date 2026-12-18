import { describe, expect, it } from 'vitest'
import { usageDashboardReplicaSchema } from '../../../../../shared/usage-dashboard/replica-protocol'
import type {
  UsageDashboardSyncReply,
  UsageDashboardSyncRequest
} from '../../../../../shared/usage-dashboard/sync-types'
import { UsageDashboardDataController } from './controller'
import { buildPersistableSliceReplicas } from './replica-sanitization'
import { fetchAtomicV2Sync } from './sync-v2-fetcher'
import { makeSanitizationLegacyResponse } from './usage-dashboard-legacy-fixtures'
import {
  createControllerTestHarness,
  makeControllerCatalogContext
} from './usage-dashboard-controller-fixtures'
import {
  FIXED_TEST_NOW_MS,
  makeReportBlock,
  makeV2SyncReply,
  makeVerifiedRemoteEnv
} from './usage-dashboard-test-fixtures'

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 12; i += 1) {
    await Promise.resolve()
  }
}

describe('UsageDashboardDataController', () => {
  it('enforces-atomic-paging-fencing-legacy-sanitization-and-clear', async () => {
    const b1 = makeReportBlock({
      scope: 'orca',
      provider: 'codex',
      version: 'v1',
      baseTokens: 1000
    })
    const b2 = makeReportBlock({
      scope: 'orca',
      provider: 'claude',
      version: 'v1',
      baseTokens: 2000
    })
    const b3 = makeReportBlock({
      scope: 'orca',
      provider: 'codex',
      version: 'v2',
      baseTokens: 3000
    })
    const b4 = makeReportBlock({
      scope: 'orca',
      provider: 'claude',
      version: 'v2',
      baseTokens: 4000
    })

    // 1. Atomic multi-page pagination: reset on page 2 discards half-page and restarts cleanly.
    let pageStep = 0
    const pagedRes = await fetchAtomicV2Sync({
      sendSync: async (req: UsageDashboardSyncRequest): Promise<UsageDashboardSyncReply> => {
        pageStep += 1
        if (pageStep === 1) {
          return makeV2SyncReply({
            epoch: 'ep-1',
            revision: 1,
            blocks: [b1, b2],
            replace: [b1],
            state: 'patch',
            nextPage: 'tok-2'
          })
        }
        if (pageStep === 2) {
          expect(req.pageToken).toBe('tok-2')
          return makeV2SyncReply({
            epoch: 'ep-2',
            revision: 2,
            blocks: [b3, b4],
            replace: [b3],
            state: 'reset',
            nextPage: 'tok-3'
          })
        }
        if (pageStep === 3) {
          expect(req.pageToken).toBeUndefined()
          return makeV2SyncReply({
            epoch: 'ep-2',
            revision: 2,
            blocks: [b3, b4],
            replace: [b3],
            state: 'reset',
            nextPage: 'tok-final'
          })
        }
        return makeV2SyncReply({
          epoch: 'ep-2',
          revision: 2,
          blocks: [b3, b4],
          replace: [b4],
          state: 'reset'
        })
      },
      baseRequest: { scopes: ['orca'], providers: 'all', action: 'read' },
      existingV2: null,
      isFenced: () => false,
      now: () => FIXED_TEST_NOW_MS
    })
    expect(pagedRes?.status).toBe('applied')
    if (pagedRes?.status === 'applied') {
      expect(pagedRes.publication.epoch).toBe('ep-2')
      expect(pagedRes.blocks.get('orca:codex')?.version).toBe('v2')
      expect(pagedRes.blocks.get('orca:claude')?.version).toBe('v2')
    }

    // Stale lower-revision reply on same epoch is fenced.
    const fencedRes = await fetchAtomicV2Sync({
      sendSync: async () =>
        makeV2SyncReply({ epoch: 'ep-2', revision: 1, blocks: [b1], state: 'patch' }),
      baseRequest: { scopes: ['orca'], providers: 'all', action: 'validate' },
      existingV2:
        pagedRes?.status === 'applied'
          ? {
              publication: pagedRes.publication,
              manifest: pagedRes.manifest,
              blocks: pagedRes.blocks,
              verifiedAtMs: FIXED_TEST_NOW_MS,
              observedAtMs: FIXED_TEST_NOW_MS,
              fromReplica: false
            }
          : null,
      isFenced: () => false,
      now: () => FIXED_TEST_NOW_MS
    })
    expect(fencedRes?.status).toBe('fenced')

    // 2. Host isolation, unpair/pairingEpoch change, protocol switch eviction (F1), F3 rejection tolerance & patch/unchanged.
    const harness = createControllerTestHarness()
    const remoteA = makeVerifiedRemoteEnv('env-a', 'Mac Mini', {
      pairingRevision: 1,
      fingerprint: 'a1b2c3d4e5f6'
    })
    const remoteB = makeVerifiedRemoteEnv('env-b', 'SIH Box', {
      pairingRevision: 1,
      fingerprint: 'f6e5d4c3b2a1'
    })
    const controller = new UsageDashboardDataController(harness.deps, {
      initialAllScopeAdmitted: false
    })
    const sel = {
      envFilter: 'all' as const,
      providerFilter: 'all' as const,
      range: '24h' as const,
      scope: 'orca' as const
    }
    controller.ensureSelection(makeControllerCatalogContext([remoteA, remoteB]), sel)
    await flushMicrotasks()
    expect(harness.syncLocalSpy).toHaveBeenCalledTimes(1)

    // Reordering + renaming remotes must NOT invalidate cached local host.
    const renamedCtx = makeControllerCatalogContext([
      makeVerifiedRemoteEnv('env-b', 'SIH Renamed', {
        pairingRevision: 1,
        fingerprint: 'f6e5d4c3b2a1'
      }),
      makeVerifiedRemoteEnv('env-a', 'Mac Renamed', {
        pairingRevision: 1,
        fingerprint: 'a1b2c3d4e5f6'
      })
    ])
    controller.ensureSelection(renamedCtx, sel)
    await flushMicrotasks()
    expect(harness.syncLocalSpy).toHaveBeenCalledTimes(1)

    // Single-provider verify patch updates ONLY codex block while keeping other 4 providers intact.
    controller.verifySelection(renamedCtx, { ...sel, envFilter: 'local' })
    await flushMicrotasks()
    expect(harness.verifyIds).toHaveLength(1)
    expect(controller.getHostEntry('local')?.v2?.blocks.get('orca:codex')?.version).toBe(
      'loc-orca-codex-v2'
    )
    expect(controller.getHostEntry('local')?.v2?.blocks.get('orca:claude')?.version).toBe(
      'loc-orca-claude'
    )

    // Upgrading remoteA from v1 -> v2 calls evictReplicaHost BEFORE writing v2 blocks (F1).
    harness.setRemoteMode('v2')
    harness.advanceMs(40_000)
    controller.ensureSelection(renamedCtx, sel)
    await flushMicrotasks()
    const firstEvict = harness.ipcLog.indexOf('evict:fp-a1b2c3d4e5f6')
    const firstV2Write = harness.ipcLog.indexOf('write:fp-a1b2c3d4e5f6:v2')
    expect(firstEvict).toBeGreaterThanOrEqual(0)
    expect(firstV2Write).toBeGreaterThan(firstEvict)

    // Single-host retryHost only retries the target host without re-fetching cached local host.
    const localBeforeRetry = harness.syncLocalSpy.mock.calls.length
    const remoteBeforeRetry = harness.syncRemoteSpy.mock.calls.length
    controller.retryHost('env-a', renamedCtx, sel)
    await flushMicrotasks()
    expect(harness.syncLocalSpy.mock.calls.length).toBe(localBeforeRetry)
    expect(harness.syncRemoteSpy.mock.calls.length).toBe(remoteBeforeRetry + 1)
    expect(harness.syncRemoteSpy.mock.calls.at(-1)?.[0]).toBe('env-a')

    // Bumping remoteA pairingRevision (pairingEpoch change) + removing remoteB immediately evicts both.
    const rePairedCtx = makeControllerCatalogContext([
      makeVerifiedRemoteEnv('env-a', 'Mac Renamed', {
        pairingRevision: 2,
        fingerprint: 'a1b2c3d4e5f6'
      })
    ])
    controller.syncCatalog(rePairedCtx)
    await flushMicrotasks()
    expect(controller.getHostEntry('env-a')?.v2).toBeNull()
    expect(harness.evictCalls.some((c) => c.hostIdentity === 'fp-a1b2c3d4e5f6')).toBe(true)
    expect(harness.evictCalls.some((c) => c.hostIdentity === 'fp-f6e5d4c3b2a1')).toBe(true)

    // 3. Admit 'all', then revoke external sessions -> strips 'all' blocks and calls setAllScopeAdmitted(false).
    controller.ensureSelection(rePairedCtx, { ...sel, scope: 'all' })
    await flushMicrotasks()
    expect(harness.admitCalls.some((c) => c.target === 'local' && c.admitted)).toBe(true)
    await controller.revokeAllScope(rePairedCtx)
    expect(controller.isAllScopeAdmitted()).toBe(false)
    expect(harness.admitCalls.some((c) => c.target === 'local' && !c.admitted)).toBe(true)
    expect(controller.getHostEntry('local')?.v2?.blocks.has('all:codex')).toBe(false)

    // 4. Clear local cache -> calls clearReplicaCache({ profileId }) and empties memory.
    await controller.clearLocalCache(rePairedCtx)
    expect(harness.clearCalls).toEqual([{ profileId: 'profile-main' }])
    expect(controller.getMemoryUsageBytes()).toBe(0)

    // 5. Kill-switch disables sync v2 and falls back cleanly to v1 query.
    harness.setSyncDisabled(true)
    controller.verifySelection(rePairedCtx, sel)
    await flushMicrotasks()
    expect(harness.queryLocalSpy).toHaveBeenCalled()

    // 6. Memory LRU budget evicts unpinned stale hosts while keeping active host cached.
    harness.setSyncDisabled(false)
    const bounded = new UsageDashboardDataController(harness.deps, {
      initialAllScopeAdmitted: false,
      memoryBudgetBytes: 130_000
    })
    bounded.ensureSelection(renamedCtx, { ...sel, envFilter: 'env-a' })
    await flushMicrotasks()
    expect(bounded.getHostEntry('env-a')?.v2).not.toBeNull()
    harness.advanceMs(1000)
    bounded.ensureSelection(renamedCtx, { ...sel, envFilter: 'local' })
    await flushMicrotasks()
    expect(bounded.getHostEntry('local')?.v2).not.toBeNull()
    expect(bounded.getHostEntry('env-a')?.v2).toBeNull()
    expect(bounded.getMemoryUsageBytes()).toBeLessThanOrEqual(130_000)
    bounded.dispose()

    // 7. Legacy sanitization passes REAL usageDashboardReplicaSchema (Unknown model, path rawModel, sessionCount=0 & >summary).
    const sanitized = buildPersistableSliceReplicas({
      kind: 'legacy',
      response: makeSanitizationLegacyResponse(),
      coveredProviders: ['claude'],
      observedAtMs: FIXED_TEST_NOW_MS,
      verifiedAtMs: FIXED_TEST_NOW_MS
    })
    expect(sanitized).toHaveLength(1)
    const parsed = usageDashboardReplicaSchema.parse(sanitized[0])
    expect(parsed.kind).toBe('legacy')
    if (parsed.kind === 'legacy') {
      expect(parsed.window.providerSummary.hasUnpricedModels).toBe(true)
      const unknownRow = parsed.window.models.find((m) => m.model === 'unknown')
      const opusRow = parsed.window.models.find((m) => m.model === 'claude-opus-4-6')
      expect(unknownRow?.rawModels).toEqual([])
      expect(unknownRow?.sessionCount).toBe(0)
      expect(opusRow?.rawModels).toEqual(['claude-opus-4-6'])
      expect(opusRow?.sessionCount).toBe(2)
    }
    controller.dispose()
  })
})
