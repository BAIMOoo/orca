import { describe, expect, it, vi } from 'vitest'
import { usageDashboardReplicaSchema } from '../../../../../shared/usage-dashboard/replica-protocol'
import type { UsageDashboardReplica } from '../../../../../shared/usage-dashboard/replica-types'
import type {
  UsageDashboardSyncReply,
  UsageDashboardSyncRequest
} from '../../../../../shared/usage-dashboard/sync-types'
import { HOUR_MS } from '../usage-dashboard-buckets'
import { UsageDashboardDataController } from './controller'
import { resolveHostReplicaBinding } from './host-binding'
import { isHostFreshForSelection } from './host-coverage'
import { buildPersistableSliceReplicas } from './replica-sanitization'
import { projectSlicesToQueryResponse } from './slice-projection'
import { fetchAtomicV2Sync } from './sync-v2-fetcher'
import type { UsageDashboardControllerDeps, UsageDashboardSliceEntry } from './types'
import {
  createControllerTestHarness,
  flushControllerMicrotasks as flushMicrotasks,
  makeControllerCatalogContext,
  makeEncryptedCloudAuthStatus,
  makeLocalAuthStatus,
  makeReconnectRequiredAuthStatus,
  makeUnverifiedAuthStatuses
} from './usage-dashboard-controller-fixtures'
import {
  makeDisabledLegacyClaudeSnapshot,
  makeLegacyCodexSnapshot,
  makeSanitizationLegacyResponse
} from './usage-dashboard-legacy-fixtures'
import {
  makeDeferred,
  makeModalClientDeps,
  makeModalResponse
} from './usage-dashboard-modal-fixtures'
import {
  FIXED_TEST_NOW_MS,
  makeHostBlocksForScopes,
  makeReportBlock,
  makeV2ReplicasFromBlocks,
  makeV2SyncReply,
  makeVerifiedRemoteEnv
} from './usage-dashboard-test-fixtures'

const DEFAULT_SEL = {
  envFilter: 'all' as const,
  providerFilter: 'all' as const,
  range: '24h' as const,
  scope: 'orca' as const
}
const LOCAL_SEL = { ...DEFAULT_SEL, envFilter: 'local' as const }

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

    // 2. Host isolation, pairingEpoch eviction, protocol switch F1, clear, kill-switch & unpinned LRU.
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
      initialAdmittedHostKeys: []
    })
    controller.ensureSelection(makeControllerCatalogContext([remoteA, remoteB]), DEFAULT_SEL)
    await flushMicrotasks()
    expect(harness.syncLocalSpy).toHaveBeenCalledTimes(1)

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
    controller.ensureSelection(renamedCtx, DEFAULT_SEL)
    await flushMicrotasks()
    expect(harness.syncLocalSpy).toHaveBeenCalledTimes(1)

    controller.verifySelection(renamedCtx, LOCAL_SEL)
    await flushMicrotasks()
    expect(harness.verifyIds).toHaveLength(1)
    expect(controller.getHostEntry('local')?.v2?.blocks.get('orca:codex')?.version).toBe(
      'loc-orca-codex-v2'
    )
    expect(controller.getHostEntry('local')?.v2?.blocks.get('orca:claude')?.version).toBe(
      'loc-orca-claude'
    )

    // Upgrading remoteA v1 -> v2 evicts BEFORE writing v2 blocks (F1).
    harness.setRemoteMode('v2')
    harness.advanceMs(40_000)
    controller.ensureSelection(renamedCtx, DEFAULT_SEL)
    await flushMicrotasks()
    const firstEvict = harness.ipcLog.indexOf('evict:fp-a1b2c3d4e5f6')
    const firstV2Write = harness.ipcLog.indexOf('write:fp-a1b2c3d4e5f6:v2:orca')
    expect(firstEvict).toBeGreaterThanOrEqual(0)
    expect(firstV2Write).toBeGreaterThan(firstEvict)

    // Single-host retryHost only retries target host.
    const localBeforeRetry = harness.syncLocalSpy.mock.calls.length
    const remoteBeforeRetry = harness.syncRemoteSpy.mock.calls.length
    controller.retryHost('env-a', renamedCtx, DEFAULT_SEL)
    await flushMicrotasks()
    expect(harness.syncLocalSpy.mock.calls.length).toBe(localBeforeRetry)
    expect(harness.syncRemoteSpy.mock.calls.length).toBe(remoteBeforeRetry + 1)

    // Bumping remoteA pairingRevision + removing remoteB immediately evicts both.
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

    // Admit 'all' -> revoke -> clear -> kill-switch.
    controller.ensureSelection(rePairedCtx, { ...DEFAULT_SEL, scope: 'all' })
    await flushMicrotasks()
    expect(harness.admitCalls.some((c) => c.target === 'local' && c.admitted)).toBe(true)
    expect((await controller.revokeAllScope(rePairedCtx)).ok).toBe(true)
    expect(controller.isAllScopeAdmittedForContext(rePairedCtx)).toBe(false)
    expect(controller.getHostEntry('local')?.v2?.blocks.has('all:codex')).toBe(false)

    expect((await controller.clearLocalCache(rePairedCtx)).ok).toBe(true)
    expect(harness.clearCalls).toEqual([{ profileId: 'profile-main' }])
    expect(controller.getMemoryUsageBytes()).toBe(0)

    harness.setSyncDisabled(true)
    controller.verifySelection(rePairedCtx, DEFAULT_SEL)
    await flushMicrotasks()
    expect(harness.queryLocalSpy).toHaveBeenCalled()

    // Unpinned host LRU eviction.
    harness.setSyncDisabled(false)
    const bounded = new UsageDashboardDataController(harness.deps, {
      initialAdmittedHostKeys: [],
      memoryBudgetBytes: 110_000
    })
    bounded.ensureSelection(renamedCtx, { ...DEFAULT_SEL, envFilter: 'env-a' })
    await flushMicrotasks()
    harness.advanceMs(1000)
    bounded.ensureSelection(renamedCtx, LOCAL_SEL)
    await flushMicrotasks()
    expect(bounded.getHostEntry('local')?.v2).not.toBeNull()
    expect(bounded.getHostEntry('env-a')?.v2).toBeNull()
    expect(bounded.getMemoryUsageBytes()).toBeLessThanOrEqual(110_000)
    bounded.dispose()

    // Legacy sanitization passes REAL usageDashboardReplicaSchema.
    const sanitized = buildPersistableSliceReplicas({
      kind: 'legacy',
      response: makeSanitizationLegacyResponse(),
      coveredProviders: ['claude'],
      observedAtMs: FIXED_TEST_NOW_MS,
      verifiedAtMs: FIXED_TEST_NOW_MS
    })
    const parsed = usageDashboardReplicaSchema.parse(sanitized[0])
    expect(parsed.kind).toBe('legacy')
    if (parsed.kind === 'legacy') {
      expect(parsed.window.providerSummary.hasUnpricedModels).toBe(true)
      expect(parsed.window.models.find((m) => m.model === 'unknown')?.rawModels).toEqual([])
      expect(parsed.window.models.find((m) => m.model === 'claude-opus-4-6')?.sessionCount).toBe(2)
    }
    controller.dispose()
  })

  it('enforces-b1-to-b9-invariants', async () => {
    const remoteA = makeVerifiedRemoteEnv('env-a', 'Mac A', {
      pairingRevision: 1,
      fingerprint: 'aaaa1111bbbb'
    })
    const remoteB = makeVerifiedRemoteEnv('env-b', 'Mac B', {
      pairingRevision: 1,
      fingerprint: 'cccc2222dddd'
    })
    const localDesc = { id: 'local', label: 'Local', kind: 'local' as const, online: true }
    const localOnlyCtx = makeControllerCatalogContext([])

    // B1: Null/unconfigured/memory-only/credentialError/managedGate never bind SQLite; encrypted cloud binds.
    for (const authStatus of makeUnverifiedAuthStatuses()) {
      const ctx = makeControllerCatalogContext([remoteA], { orcaProfileAuthStatus: authStatus })
      expect(resolveHostReplicaBinding(localDesc, ctx).binding).toBeNull()
      expect(resolveHostReplicaBinding(ctx.environments[1], ctx).binding).toBeNull()
    }
    const cloudCtx = makeControllerCatalogContext([remoteA], {
      orcaProfileAuthStatus: makeEncryptedCloudAuthStatus()
    })
    expect(resolveHostReplicaBinding(localDesc, cloudCtx).binding).not.toBeNull()

    // B1: null auth performs 0 disk calls; pre-render snapshot gates auth/epoch transitions; closed-modal revocation evicts.
    const readSpyB1 = vi.fn(async () => ({ ok: true as const, value: [] }))
    const writeSpyB1 = vi.fn(async () => ({ ok: true as const, value: { evictedBlocks: 0 } }))
    const evictSpyB1 = vi.fn(async () => ({
      ok: true as const,
      value: { clearedBlocks: 0, clearedHosts: 1 }
    }))
    const b1NullCtx = makeControllerCatalogContext([remoteA], { orcaProfileAuthStatus: null })
    const b1VerifiedCtx = makeControllerCatalogContext([remoteA])
    const b1Ctrl = new UsageDashboardDataController(
      {
        ...createControllerTestHarness().deps,
        readReplicas: readSpyB1,
        writeReplica: writeSpyB1,
        evictReplicaHost: evictSpyB1
      },
      { initialAdmittedHostKeys: [] }
    )
    b1Ctrl.ensureSelection(b1NullCtx, LOCAL_SEL)
    await flushMicrotasks()
    expect(readSpyB1).not.toHaveBeenCalled()
    expect(writeSpyB1).not.toHaveBeenCalled()
    expect(b1Ctrl.getViewSnapshot(b1VerifiedCtx, LOCAL_SEL).hasData).toBe(false)
    b1Ctrl.syncCatalog(b1VerifiedCtx)
    expect(b1Ctrl.getHostEntry('local')?.v2).toBeNull()
    expect(evictSpyB1).not.toHaveBeenCalled()

    b1Ctrl.ensureSelection(b1VerifiedCtx, LOCAL_SEL)
    await flushMicrotasks()
    b1Ctrl.detachModal()
    b1Ctrl.syncCatalog(
      makeControllerCatalogContext([remoteA], {
        orcaProfileAuthStatus: makeReconnectRequiredAuthStatus()
      })
    )
    await flushMicrotasks()
    expect(b1Ctrl.getHostEntry('local')?.v2).toBeNull()
    expect(evictSpyB1).toHaveBeenCalledWith({
      profileId: 'profile-main',
      hostIdentity: 'local-host'
    })
    b1Ctrl.dispose()

    // B1: Web null->null pairingRevision bump fences & gates pre-render view.
    const webCtx1 = makeControllerCatalogContext([remoteA], { isWebClient: true })
    const webCtx2 = makeControllerCatalogContext(
      [
        makeVerifiedRemoteEnv('env-a', 'Mac A', { pairingRevision: 2, fingerprint: 'aaaa1111bbbb' })
      ],
      { isWebClient: true }
    )
    const webHarness = createControllerTestHarness()
    webHarness.setRemoteMode('v2')
    const webCtrl = new UsageDashboardDataController(webHarness.deps, {
      initialAdmittedHostKeys: []
    })
    const selA = { ...DEFAULT_SEL, envFilter: 'env-a' as const }
    webCtrl.ensureSelection(webCtx1, selA)
    await flushMicrotasks()
    expect(webCtrl.getViewSnapshot(webCtx2, selA).hasData).toBe(false)
    webCtrl.syncCatalog(webCtx2)
    expect(webCtrl.getHostEntry('env-a')?.v2).toBeNull()
    webCtrl.dispose()

    // B2: Out-of-order concurrent v2 (rev 2 finishes AFTER rev 3) discarded; late v2 hydration cannot overwrite live v1.
    const page2Deferred = makeDeferred<UsageDashboardSyncReply>()
    const b2Rev1 = makeHostBlocksForScopes({
      scopes: ['orca'],
      baseTokensPerProvider: 1000,
      versionPrefix: 'r1'
    })
    const b2Rev2 = makeHostBlocksForScopes({
      scopes: ['orca'],
      baseTokensPerProvider: 2000,
      versionPrefix: 'r2'
    })
    const b2Rev3 = makeHostBlocksForScopes({
      scopes: ['orca'],
      baseTokensPerProvider: 3000,
      versionPrefix: 'r3'
    })
    const b2Writes: number[] = []
    let b2LocalCall = 0
    const b2Ctrl = new UsageDashboardDataController(
      {
        ...createControllerTestHarness().deps,
        syncLocalDashboard: vi.fn(async (req: UsageDashboardSyncRequest) => {
          b2LocalCall += 1
          if (req.action === 'verify') {
            return makeV2SyncReply({
              epoch: 'ep-b2',
              revision: 3,
              blocks: b2Rev3,
              state: 'patch',
              job: { id: req.verifyId ?? 'v', state: 'complete', retryAfterMs: 0 }
            })
          }
          if (b2LocalCall === 1) {
            return makeV2SyncReply({ epoch: 'ep-b2', revision: 1, blocks: b2Rev1, state: 'reset' })
          }
          if (!req.pageToken) {
            return makeV2SyncReply({
              epoch: 'ep-b2',
              revision: 2,
              blocks: b2Rev2,
              replace: [b2Rev2[0]],
              state: 'patch',
              nextPage: 'p2'
            })
          }
          return page2Deferred.promise
        }),
        writeReplica: vi.fn(async (req) => {
          if (req.replica.kind === 'v2') {
            b2Writes.push(req.replica.publication.revision)
          }
          return { ok: true as const, value: { evictedBlocks: 0 } }
        }),
        now: () => FIXED_TEST_NOW_MS + (b2LocalCall > 1 ? 20_000 : 0)
      },
      { initialAdmittedHostKeys: [] }
    )
    b2Ctrl.ensureSelection(localOnlyCtx, LOCAL_SEL)
    await flushMicrotasks()
    b2Ctrl.ensureSelection(localOnlyCtx, LOCAL_SEL)
    await flushMicrotasks()
    b2Ctrl.verifySelection(localOnlyCtx, LOCAL_SEL)
    await flushMicrotasks()
    expect(b2Ctrl.getHostEntry('local')?.v2?.publication.revision).toBe(3)
    page2Deferred.resolve(
      makeV2SyncReply({
        epoch: 'ep-b2',
        revision: 2,
        blocks: b2Rev2,
        replace: b2Rev2.slice(1),
        state: 'patch'
      })
    )
    await flushMicrotasks()
    expect(b2Ctrl.getHostEntry('local')?.v2?.publication.revision).toBe(3)
    expect(b2Writes).not.toContain(2)
    b2Ctrl.dispose()

    const replicaDeferred = makeDeferred<{ ok: true; value: UsageDashboardReplica[] }>()
    const b2LiveV1Ctrl = new UsageDashboardDataController(
      {
        ...createControllerTestHarness().deps,
        isSyncV2Disabled: () => true,
        readReplicas: vi.fn(() => replicaDeferred.promise),
        queryLocalDashboard: vi.fn(async (req) => makeModalResponse(req, 500_000))
      },
      { initialAdmittedHostKeys: [] }
    )
    b2LiveV1Ctrl.ensureSelection(localOnlyCtx, LOCAL_SEL)
    await flushMicrotasks()
    replicaDeferred.resolve({ ok: true, value: makeV2ReplicasFromBlocks('ep-old', 9, b2Rev1) })
    await flushMicrotasks()
    expect(b2LiveV1Ctrl.getHostEntry('local')?.protocol).toBe('v1')
    expect(b2LiveV1Ctrl.getHostEntry('local')?.v2).toBeNull()
    b2LiveV1Ctrl.dispose()

    // B3: Cross-hour single-provider verify drops incompatible old-hour blocks (no crash); interrupted SQLite picks newest consistent group.
    let b3Now = FIXED_TEST_NOW_MS
    const b3NextHourMs = FIXED_TEST_NOW_MS + HOUR_MS
    const b3NextCodex = makeReportBlock({
      scope: 'orca',
      provider: 'codex',
      version: 'h1-codex',
      baseTokens: 2500,
      asOfMs: b3NextHourMs
    })
    const b3Ctrl = new UsageDashboardDataController(
      {
        ...createControllerTestHarness().deps,
        now: () => b3Now,
        syncLocalDashboard: vi.fn(async (req: UsageDashboardSyncRequest) =>
          req.action === 'verify'
            ? makeV2SyncReply({
                epoch: 'ep-b3',
                revision: 2,
                blocks: [b3NextCodex],
                replace: [b3NextCodex],
                state: 'patch',
                asOfMs: b3NextHourMs,
                job: { id: req.verifyId ?? 'v', state: 'complete', retryAfterMs: 0 }
              })
            : makeV2SyncReply({
                epoch: 'ep-b3',
                revision: 1,
                blocks: b2Rev1,
                state: 'reset',
                asOfMs: FIXED_TEST_NOW_MS
              })
        )
      },
      { initialAdmittedHostKeys: [] }
    )
    b3Ctrl.ensureSelection(localOnlyCtx, LOCAL_SEL)
    await flushMicrotasks()
    b3Now = b3NextHourMs
    b3Ctrl.verifySelection(localOnlyCtx, {
      ...DEFAULT_SEL,
      envFilter: 'local',
      providerFilter: 'codex'
    })
    await flushMicrotasks()
    const b3Snap = b3Ctrl.getViewSnapshot(localOnlyCtx, {
      ...DEFAULT_SEL,
      envFilter: 'local',
      providerFilter: 'all'
    })
    expect(b3Snap).toMatchObject({ hasData: true, isPartialCoverage: true, coveredHostCount: 0 })
    expect(b3Ctrl.getHostEntry('local')?.v2?.blocks.size).toBe(1)
    b3Ctrl.dispose()

    const mixedReplicas: UsageDashboardReplica[] = [
      ...makeV2ReplicasFromBlocks(
        'ep-old',
        99,
        [
          makeReportBlock({
            scope: 'orca',
            provider: 'claude',
            version: 'old',
            baseTokens: 9999,
            asOfMs: FIXED_TEST_NOW_MS - 2 * HOUR_MS
          })
        ],
        FIXED_TEST_NOW_MS - 2 * HOUR_MS
      ),
      ...makeV2ReplicasFromBlocks(
        'ep-new',
        1,
        [
          makeReportBlock({
            scope: 'orca',
            provider: 'claude',
            version: 'r1',
            baseTokens: 1111,
            asOfMs: FIXED_TEST_NOW_MS
          })
        ],
        FIXED_TEST_NOW_MS
      ),
      ...makeV2ReplicasFromBlocks('ep-new', 2, [b3NextCodex], b3NextHourMs)
    ]
    const b3HydrateCtrl = new UsageDashboardDataController(
      {
        ...createControllerTestHarness().deps,
        readReplicas: vi.fn(async () => ({ ok: true as const, value: mixedReplicas })),
        syncLocalDashboard: vi.fn(() => new Promise<UsageDashboardSyncReply>(() => undefined)),
        now: () => b3NextHourMs
      },
      { initialAdmittedHostKeys: [] }
    )
    b3HydrateCtrl.ensureSelection(localOnlyCtx, LOCAL_SEL)
    await flushMicrotasks()
    expect(b3HydrateCtrl.getHostEntry('local')?.v2?.publication).toMatchObject({
      epoch: 'ep-new',
      revision: 2
    })
    expect(b3HydrateCtrl.getHostEntry('local')?.v2?.blocks.size).toBe(1)
    b3HydrateCtrl.dispose()

    // B4: Slice boundary non-merge, legacy disabled/failed never fabricates 0 slices, 24h notice does not block 7d, rollover marks stale.
    const persistedSlice = buildPersistableSliceReplicas({
      kind: 'legacy',
      response: makeSanitizationLegacyResponse(),
      coveredProviders: ['claude'],
      observedAtMs: FIXED_TEST_NOW_MS - HOUR_MS,
      verifiedAtMs: FIXED_TEST_NOW_MS - HOUR_MS
    })[0]
    expect(persistedSlice).toBeDefined()
    const baseSlice: UsageDashboardSliceEntry = {
      ...persistedSlice,
      fromReplica: true,
      combinedCacheReadWrite: false,
      lastAccessedAtMs: FIXED_TEST_NOW_MS
    }
    const shiftedSlice: UsageDashboardSliceEntry = {
      ...baseSlice,
      provider: 'codex',
      window: { ...baseSlice.window, endMs: baseSlice.window.endMs + 86_400_000 },
      buckets: baseSlice.buckets.map((b) => ({ ...b, bucketStartMs: b.bucketStartMs + 86_400_000 }))
    }
    const projectedSlices = projectSlicesToQueryResponse({
      slices: [baseSlice, shiftedSlice],
      range: '7d',
      scope: 'orca',
      providerFilter: 'all',
      fallbackNowMs: FIXED_TEST_NOW_MS
    })
    expect(projectedSlices?.matchedCount).toBe(1)
    expect(projectedSlices?.excludedByBoundaryCount).toBe(1)

    const persistedLegacyProviders: string[] = []
    const activeCodex = makeLegacyCodexSnapshot({
      day: '2026-12-15',
      sessions: 2,
      inputTokens: 5000,
      costUsd: 2
    })
    const disabledClaude = makeDisabledLegacyClaudeSnapshot()
    const b4Ctrl = new UsageDashboardDataController(
      {
        ...createControllerTestHarness().deps,
        isSyncV2Disabled: () => true,
        queryLocalDashboard: vi.fn(async () => null),
        queryLocalLegacy: vi.fn(async () => ({
          codex: activeCodex,
          claude: disabledClaude,
          errors: { muse: 'denied' }
        })),
        writeReplica: vi.fn(async (req) => {
          if (req.replica.kind === 'legacy') {
            persistedLegacyProviders.push(req.replica.provider)
          }
          return { ok: true as const, value: { evictedBlocks: 0 } }
        })
      },
      { initialAdmittedHostKeys: [] }
    )
    b4Ctrl.ensureSelection(localOnlyCtx, { ...DEFAULT_SEL, envFilter: 'local', range: '24h' })
    await flushMicrotasks()
    b4Ctrl.ensureSelection(localOnlyCtx, { ...DEFAULT_SEL, envFilter: 'local', range: '7d' })
    await flushMicrotasks()
    expect(persistedLegacyProviders).toEqual(['codex'])
    const legacy7dSnap = b4Ctrl.getViewSnapshot(localOnlyCtx, {
      ...DEFAULT_SEL,
      envFilter: 'local',
      range: '7d'
    })
    expect(legacy7dSnap.notices.some((n) => n.kind === 'legacy-disabled')).toBe(true)
    expect(legacy7dSnap.notices.some((n) => n.kind === 'legacy-partial-failed')).toBe(true)
    expect(
      isHostFreshForSelection(
        b4Ctrl.getHostEntry('local')!,
        { scope: 'orca', range: '7d', providerFilter: 'all' },
        FIXED_TEST_NOW_MS + 24 * HOUR_MS
      )
    ).toBe(false)
    b4Ctrl.dispose()

    // B5: Per-(profile, host) admission isolation + auto re-admission after evict/protocol switch.
    const b5ScopesByEnv: Record<string, string[][]> = {}
    const b5Harness = createControllerTestHarness()
    b5Harness.setRemoteMode('v1')
    const b5Deps: UsageDashboardControllerDeps = {
      ...b5Harness.deps,
      syncRemoteDashboard: vi.fn(async (envId, req) => {
        ;(b5ScopesByEnv[envId] ??= []).push([...req.scopes])
        return makeV2SyncReply({
          epoch: `ep-${envId}`,
          revision: 1,
          blocks: makeHostBlocksForScopes({
            scopes: req.scopes,
            baseTokensPerProvider: 1000,
            versionPrefix: envId
          })
        })
      })
    }
    const b5Ctrl = new UsageDashboardDataController(b5Deps, { initialAdmittedHostKeys: [] })
    const ctxOnlyA = makeControllerCatalogContext([remoteA])
    const ctxAB = makeControllerCatalogContext([remoteA, remoteB])
    b5Ctrl.ensureSelection(ctxOnlyA, { ...DEFAULT_SEL, envFilter: 'env-a', scope: 'all' })
    await flushMicrotasks()
    b5Harness.setRemoteMode('v2')
    b5Harness.advanceMs(40_000)
    b5Ctrl.ensureSelection(ctxOnlyA, { ...DEFAULT_SEL, envFilter: 'env-a', scope: 'all' })
    await flushMicrotasks()
    const evictIdx = b5Harness.ipcLog.lastIndexOf('evict:fp-aaaa1111bbbb')
    const reAdmitIdx = b5Harness.ipcLog.indexOf('admit:replica:fp-aaaa1111bbbb:1', evictIdx)
    const writeAllIdx = b5Harness.ipcLog.indexOf('write:fp-aaaa1111bbbb:v2:all', evictIdx)
    expect(evictIdx).toBeGreaterThanOrEqual(0)
    expect(reAdmitIdx).toBeGreaterThan(evictIdx)
    expect(writeAllIdx).toBeGreaterThan(reAdmitIdx)
    b5Ctrl.ensureSelection(ctxAB, { ...DEFAULT_SEL, envFilter: 'env-b', scope: 'orca' })
    await flushMicrotasks()
    expect(b5ScopesByEnv['env-b']).toEqual([['orca']])
    const workProfileCtx = makeControllerCatalogContext([remoteA], {
      activeOrcaProfileId: 'profile-work',
      orcaProfileAuthStatus: makeLocalAuthStatus('profile-work')
    })
    expect(b5Ctrl.isAllScopeAdmittedForContext(workProfileCtx, 'env-a')).toBe(false)
    b5Ctrl.dispose()

    // B6: Clear & Revoke await IPC confirmation; failure hides memory but never fakes success & keeps retryable state.
    let failClear = true
    let failRevoke = true
    const b6Ctrl = new UsageDashboardDataController(
      {
        ...createControllerTestHarness().deps,
        clearReplicaCache: vi.fn(async () =>
          failClear
            ? { ok: false as const, reason: 'busy' as const }
            : { ok: true as const, value: { clearedBlocks: 1, clearedHosts: 1 } }
        ),
        setAllScopeAdmitted: vi.fn(async (req) =>
          !req.admitted && failRevoke
            ? { ok: false as const, reason: 'worker-failed' as const }
            : { ok: true as const, value: null }
        )
      },
      { initialAdmittedHostKeys: [] }
    )
    b6Ctrl.ensureSelection(localOnlyCtx, { ...DEFAULT_SEL, envFilter: 'local', scope: 'all' })
    await flushMicrotasks()
    expect((await b6Ctrl.revokeAllScope(localOnlyCtx)).ok).toBe(false)
    expect(b6Ctrl.getViewSnapshot(localOnlyCtx, LOCAL_SEL)).toMatchObject({
      externalScopeRevoked: false,
      externalScopeRevokeFailed: true,
      allScopeAdmitted: true
    })
    expect(b6Ctrl.getHostEntry('local')?.v2?.blocks.has('all:codex')).toBe(false)
    failRevoke = false
    expect((await b6Ctrl.revokeAllScope(localOnlyCtx)).ok).toBe(true)
    expect(b6Ctrl.getViewSnapshot(localOnlyCtx, LOCAL_SEL).externalScopeRevoked).toBe(true)

    expect((await b6Ctrl.clearLocalCache(localOnlyCtx)).ok).toBe(false)
    expect(b6Ctrl.getViewSnapshot(localOnlyCtx, LOCAL_SEL)).toMatchObject({
      cacheCleared: false,
      cacheClearFailed: true
    })
    expect(b6Ctrl.getMemoryUsageBytes()).toBe(0)
    failClear = false
    expect((await b6Ctrl.clearLocalCache(localOnlyCtx)).ok).toBe(true)
    expect(b6Ctrl.getViewSnapshot(localOnlyCtx, LOCAL_SEL).cacheCleared).toBe(true)
    b6Ctrl.dispose()

    // B7: Verify failed/partial handling, narrow scope, and Modal detach cleanup.
    const verifyScopesSent: string[][] = []
    let verifyJobMode: 'queued' | 'failed' | 'partial' = 'failed'
    const b7Blocks = makeHostBlocksForScopes({
      scopes: ['orca', 'all'],
      baseTokensPerProvider: 1000,
      versionPrefix: 'b7'
    })
    const b7Ctrl = new UsageDashboardDataController(
      {
        ...createControllerTestHarness().deps,
        syncLocalDashboard: vi.fn(async (req: UsageDashboardSyncRequest) => {
          if (req.action === 'verify') {
            verifyScopesSent.push([...req.scopes])
            return makeV2SyncReply({
              epoch: 'ep-b7',
              revision: 1,
              blocks: b7Blocks,
              replace: [],
              state: verifyJobMode === 'partial' ? 'partial' : 'unchanged',
              job: {
                id: req.verifyId ?? 'v',
                state: verifyJobMode,
                retryAfterMs: verifyJobMode === 'queued' ? 200 : 0
              }
            })
          }
          return makeV2SyncReply({ epoch: 'ep-b7', revision: 1, blocks: b7Blocks, state: 'reset' })
        })
      },
      { initialAdmittedHostKeys: ['profile-main::local-host'] }
    )
    b7Ctrl.attachModal()
    b7Ctrl.ensureSelection(localOnlyCtx, LOCAL_SEL)
    await flushMicrotasks()
    b7Ctrl.verifySelection(localOnlyCtx, LOCAL_SEL)
    await flushMicrotasks()
    expect(verifyScopesSent[0]).toEqual(['orca'])
    expect(b7Ctrl.getHostEntry('local')?.activeVerifyId).toBeNull()
    expect(b7Ctrl.getHostEntry('local')?.v2?.blocks.size).toBe(10)
    expect(b7Ctrl.getViewSnapshot(localOnlyCtx, LOCAL_SEL).failedHostIds).toEqual(['local'])
    verifyJobMode = 'partial'
    b7Ctrl.verifySelection(localOnlyCtx, LOCAL_SEL)
    await flushMicrotasks()
    expect(b7Ctrl.getViewSnapshot(localOnlyCtx, LOCAL_SEL)).toMatchObject({
      isPartialCoverage: true,
      failedHostIds: ['local']
    })
    verifyJobMode = 'queued'
    b7Ctrl.verifySelection(localOnlyCtx, LOCAL_SEL)
    await flushMicrotasks()
    expect(b7Ctrl.getHostEntry('local')?.activeVerifyId).not.toBeNull()
    b7Ctrl.detachModal()
    expect(b7Ctrl.getHostEntry('local')?.activeVerifyId).toBeNull()
    expect(b7Ctrl.getViewSnapshot(localOnlyCtx, LOCAL_SEL).isRefreshing).toBe(false)
    b7Ctrl.dispose()

    // B8: Hard memory cap converges <= maxBytes even when ALL hosts are pinned.
    const b8Harness = createControllerTestHarness()
    b8Harness.setRemoteMode('v2')
    const b8Ctrl = new UsageDashboardDataController(b8Harness.deps, {
      initialAdmittedHostKeys: [],
      memoryBudgetBytes: 90_000
    })
    b8Ctrl.ensureSelection(ctxAB, { ...DEFAULT_SEL, envFilter: 'all', scope: 'all' })
    await flushMicrotasks()
    expect(b8Ctrl.getMemoryUsageBytes()).toBeLessThanOrEqual(90_000)
    b8Ctrl.dispose()

    // B9: Background poll enforces background=true, wake=false across protocols & pauses when Limits is active.
    vi.useFakeTimers()
    try {
      vi.setSystemTime(FIXED_TEST_NOW_MS)
      const capOpts: ({ background?: boolean; wake?: boolean } | undefined)[] = []
      const v1Opts: ({ background?: boolean; wake?: boolean } | undefined)[] = []
      const legacyOpts: ({ background?: boolean; wake?: boolean } | undefined)[] = []
      let remoteCapMode: 'v1' | 'legacy' = 'v1'
      const b9Ctrl = new UsageDashboardDataController(
        {
          ...makeModalClientDeps({}),
          checkRemoteCapabilitiesV2: vi.fn(async (_id, opts) => {
            capOpts.push(opts)
            return {
              supportsSyncV2: false,
              supportsDashboard: remoteCapMode === 'v1',
              supportsLegacyAnalytics: true
            }
          }),
          queryRemoteDashboard: vi.fn(async (_id, req, opts) => {
            v1Opts.push(opts)
            return makeModalResponse(req, 1000)
          }),
          queryRemoteLegacy: vi.fn(async (_id, _req, opts) => {
            legacyOpts.push(opts)
            return { codex: activeCodex }
          }),
          now: () => Date.now()
        },
        { initialAdmittedHostKeys: [] }
      )
      b9Ctrl.attachModal()
      b9Ctrl.ensureSelection(
        ctxOnlyA,
        { ...DEFAULT_SEL, envFilter: 'env-a', range: '7d' },
        { trigger: 'background' }
      )
      await flushMicrotasks()
      expect(capOpts.at(-1)).toEqual({ background: true, wake: false })
      expect(v1Opts.at(-1)).toMatchObject({ background: true, wake: false })
      remoteCapMode = 'legacy'
      b9Ctrl.ensureSelection(
        ctxAB,
        { ...DEFAULT_SEL, envFilter: 'env-b', range: '7d' },
        { trigger: 'background' }
      )
      await flushMicrotasks()
      expect(legacyOpts.at(-1)).toMatchObject({ background: true, wake: false })
      const callsBeforeLimits = capOpts.length
      b9Ctrl.setUsagePollingActive(false)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(capOpts.length).toBe(callsBeforeLimits)
      b9Ctrl.dispose()
    } finally {
      vi.useRealTimers()
    }
  })
})
