// @vitest-environment happy-dom
import React from 'react'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { USAGE_DASHBOARD_PROVIDERS } from '../../../../../shared/usage-dashboard/constants'
import type {
  UsageDashboardEvictReplicaHostRequest,
  UsageDashboardReplica,
  UsageDashboardReplicaClearCounts,
  UsageDashboardReplicaHostBinding
} from '../../../../../shared/usage-dashboard/replica-types'
import type {
  UsageDashboardSyncReply,
  UsageDashboardSyncRequest
} from '../../../../../shared/usage-dashboard/sync-types'
import type {
  UsageDashboardProviderId,
  UsageDashboardQueryRequest,
  UsageDashboardQueryResponse,
  UsageDashboardScope
} from '../usage-dashboard-contract'
import { useUsageDashboardStore } from '../usage-dashboard-store'
import UsageDashboardModal, { type UsageDashboardModalProps } from '../UsageDashboardModal'
import {
  USAGE_DASHBOARD_ALL_ADMITTED_HOSTS_KEY,
  USAGE_DASHBOARD_PENDING_ALL_REVOKES_KEY
} from './all-scope-admission'
import { shouldRejectStaleV2Install } from './block-boundaries'
import { UsageDashboardDataController } from './controller'
import { resolveHostReplicaBinding } from './host-binding'
import { findCachedV1Response } from './host-coverage'
import { fetchAtomicV2Sync } from './sync-v2-fetcher'
import type { RemoteSyncCallOptions, UsageDashboardControllerDeps } from './types'
import {
  createControllerTestHarness,
  flushControllerMicrotasks as flushMicrotasks,
  makeControllerCatalogContext,
  makeEncryptedCloudAuthStatus,
  makeLocalAuthStatus,
  makeReconnectRequiredAuthStatus
} from './usage-dashboard-controller-fixtures'
import {
  installModalWindowApiMock,
  makeDeferred,
  makeModalResponse
} from './usage-dashboard-modal-fixtures'
import {
  FIXED_TEST_NOW_MS,
  makeHostBlocksForScopes,
  makeV2ReplicasFromBlocks,
  makeV2SyncReply,
  makeVerifiedRemoteEnv,
  makeVerifiedRuntimeStatus
} from './usage-dashboard-test-fixtures'

const DEFAULT_SEL = {
  envFilter: 'all' as const,
  providerFilter: 'all' as const,
  range: '24h' as const,
  scope: 'orca' as const
}
const LOCAL_SEL = { ...DEFAULT_SEL, envFilter: 'local' as const }
const V2_CAPS = { supportsSyncV2: true, supportsDashboard: true, supportsLegacyAnalytics: false }

const mkBlocks = (
  scopes: readonly UsageDashboardScope[],
  baseTokensPerProvider: number,
  versionPrefix: string,
  asOfMs?: number
) => makeHostBlocksForScopes({ scopes, baseTokensPerProvider, versionPrefix, asOfMs })

const mkCtrl = (overrides: Partial<UsageDashboardControllerDeps>, admitted?: readonly string[]) =>
  new UsageDashboardDataController(
    { ...createControllerTestHarness().deps, ...overrides },
    admitted ? { initialAdmittedHostKeys: admitted } : undefined
  )

function makeV1ProvidersResponse(
  req: UsageDashboardQueryRequest,
  counts: Partial<Record<UsageDashboardProviderId, number>>,
  nowMs: number
): UsageDashboardQueryResponse {
  const total = Object.values(counts).reduce((sum, value) => sum + (value ?? 0), 0)
  const base = makeModalResponse(req, total)
  const template = base.providers[0]
  return {
    ...base,
    generatedAtMs: nowMs,
    providers: USAGE_DASHBOARD_PROVIDERS.flatMap((provider) => {
      const tokens = counts[provider]
      return tokens === undefined
        ? []
        : [{ ...template, provider, uncachedInputTokens: tokens, totalProcessedTokens: tokens }]
    })
  }
}

type RealReplicaStore = {
  readReplicas(binding: UsageDashboardReplicaHostBinding): UsageDashboardReplica[]
  writeReplica(
    binding: UsageDashboardReplicaHostBinding,
    replica: UsageDashboardReplica
  ): { evictedBlocks: number }
  evictHost(req: UsageDashboardEvictReplicaHostRequest): UsageDashboardReplicaClearCounts
  setAllScopeAdmitted(binding: UsageDashboardReplicaHostBinding, admitted: boolean): void
  clearAll(profileId: string): UsageDashboardReplicaClearCounts
  close(): void
}

type RealReplicaStoreModule = {
  readonly ReplicaStore: { open(baseDir: string): RealReplicaStore }
}

async function openRealReplicaStore(baseDir: string): Promise<RealReplicaStore> {
  const modulePath = [
    '..',
    '..',
    '..',
    '..',
    '..',
    'main',
    'usage-dashboard',
    'replica',
    'replica-store'
  ].join('/')
  const mod = await vi.importActual<RealReplicaStoreModule>(modulePath)
  return mod.ReplicaStore.open(baseDir)
}

function wireReplicaStoreDeps(
  getStore: () => RealReplicaStore
): Partial<UsageDashboardControllerDeps> {
  return {
    readReplicas: async ({ binding }) => ({
      ok: true as const,
      value: getStore().readReplicas(binding)
    }),
    writeReplica: async ({ binding, replica }) => ({
      ok: true as const,
      value: getStore().writeReplica(binding, replica)
    }),
    evictReplicaHost: async (req) => ({ ok: true as const, value: getStore().evictHost(req) }),
    clearReplicaCache: async ({ profileId }) => ({
      ok: true as const,
      value: getStore().clearAll(profileId)
    }),
    setAllScopeAdmitted: async (req) => {
      if (req.target === 'replica') {
        getStore().setAllScopeAdmitted(req.binding, req.admitted)
      }
      return { ok: true as const, value: null }
    }
  }
}

const ModalComponent: React.FC<UsageDashboardModalProps> = UsageDashboardModal
const renderModal = (controller: UsageDashboardDataController) =>
  render(
    React.createElement(
      TooltipProvider,
      null,
      React.createElement(ModalComponent, { controller, isWebClientOverride: false })
    )
  )

describe('closes-r3-final-five-subcases', () => {
  const prevEnvs = useAppStore.getState().runtimeEnvironments
  const prevStatuses = useAppStore.getState().runtimeStatusByEnvironmentId
  const prevProfile = useAppStore.getState().activeOrcaProfileId
  const prevAuth = useAppStore.getState().orcaProfileAuthStatus
  const prevWindowApi: unknown = Reflect.get(window, 'api')

  beforeEach(() => {
    window.localStorage.clear()
    useUsageDashboardStore.getState().resetForTests()
    useAppStore.setState({
      runtimeEnvironments: [],
      runtimeStatusByEnvironmentId: new Map(),
      activeOrcaProfileId: 'profile-main',
      orcaProfileAuthStatus: makeLocalAuthStatus('profile-main')
    })
    installModalWindowApiMock()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: prevWindowApi
    })
    useAppStore.setState({
      runtimeEnvironments: prevEnvs,
      runtimeStatusByEnvironmentId: prevStatuses,
      activeOrcaProfileId: prevProfile,
      orcaProfileAuthStatus: prevAuth
    })
  })

  it('B2: rejects same-epoch lower revision on hydrated replicas while installing new epochs', async () => {
    const rev2Blocks = mkBlocks(['orca'], 2000, 'b2-r2')
    const rev1Blocks = mkBlocks(['orca'], 1000, 'b2-r1')
    const newEpochBlocks = mkBlocks(['orca'], 3000, 'b2-ep2')
    const rev2Replicas = makeV2ReplicasFromBlocks('ep-b2', 2, rev2Blocks)
    const rev1Reset = makeV2SyncReply({ epoch: 'ep-b2', revision: 1, blocks: rev1Blocks })
    const rev1Patch = makeV2SyncReply({
      epoch: 'ep-b2',
      revision: 1,
      blocks: rev1Blocks,
      replace: [rev1Blocks[0]],
      state: 'patch'
    })
    const rev1Unchanged = makeV2SyncReply({
      epoch: 'ep-b2',
      revision: 1,
      blocks: rev1Blocks,
      replace: [],
      state: 'unchanged'
    })
    const nextEpochReset = makeV2SyncReply({
      epoch: 'ep-b2-next',
      revision: 1,
      blocks: newEpochBlocks
    })

    const localCtx = makeControllerCatalogContext([])
    const liveDeferred = makeDeferred<UsageDashboardSyncReply>()
    let nextSyncReply: UsageDashboardSyncReply = rev1Reset
    let useDeferred = true
    const ctrl = mkCtrl(
      {
        readReplicas: vi.fn(async () => ({ ok: true as const, value: rev2Replicas })),
        syncLocalDashboard: vi.fn(async () => (useDeferred ? liveDeferred.promise : nextSyncReply))
      },
      []
    )
    ctrl.ensureSelection(localCtx, LOCAL_SEL)
    await flushMicrotasks()

    const hydratedV2 = ctrl.getHostEntry('local')?.v2
    expect(hydratedV2?.fromReplica).toBe(true)
    expect(hydratedV2?.publication).toMatchObject({ epoch: 'ep-b2', revision: 2 })
    expect(ctrl.getViewSnapshot(localCtx, LOCAL_SEL).data?.totals.totalProcessedTokens).toBe(10_000)

    for (const staleReply of [rev1Reset, rev1Patch, rev1Unchanged]) {
      const fetchRes = await fetchAtomicV2Sync({
        sendSync: async () => staleReply,
        baseRequest: { scopes: ['orca'], providers: 'all', action: 'validate' },
        existingV2: hydratedV2,
        isFenced: () => false,
        now: () => FIXED_TEST_NOW_MS
      })
      expect(fetchRes?.status).toBe('fenced')
    }

    const appliedRev1 = await fetchAtomicV2Sync({
      sendSync: async () => rev1Reset,
      baseRequest: { scopes: ['orca'], providers: 'all', action: 'read' },
      existingV2: null,
      isFenced: () => false,
      now: () => FIXED_TEST_NOW_MS
    })
    expect(appliedRev1?.status).toBe('applied')
    if (appliedRev1?.status === 'applied') {
      expect(shouldRejectStaleV2Install(hydratedV2!, appliedRev1, 1, 0)).toBe(true)
    }

    // Same-epoch rev1 reply delivered to controller must never downgrade hydrated rev2.
    liveDeferred.resolve(rev1Reset)
    await flushMicrotasks()
    expect(ctrl.getHostEntry('local')?.v2?.publication).toMatchObject({
      epoch: 'ep-b2',
      revision: 2
    })
    expect(ctrl.getViewSnapshot(localCtx, LOCAL_SEL).data?.totals.totalProcessedTokens).toBe(10_000)

    // Opposite: a different epoch with rev1 installs cleanly over the hydrated replica.
    const appliedNextEpoch = await fetchAtomicV2Sync({
      sendSync: async () => nextEpochReset,
      baseRequest: { scopes: ['orca'], providers: 'all', action: 'validate' },
      existingV2: hydratedV2,
      isFenced: () => false,
      now: () => FIXED_TEST_NOW_MS
    })
    expect(appliedNextEpoch?.status).toBe('applied')
    if (appliedNextEpoch?.status === 'applied') {
      expect(shouldRejectStaleV2Install(hydratedV2!, appliedNextEpoch, 2, 0)).toBe(false)
    }

    useDeferred = false
    nextSyncReply = nextEpochReset
    ctrl.verifySelection(localCtx, LOCAL_SEL)
    await flushMicrotasks()
    expect(ctrl.getHostEntry('local')?.v2?.publication).toMatchObject({
      epoch: 'ep-b2-next',
      revision: 1
    })
    expect(ctrl.getHostEntry('local')?.v2?.fromReplica).toBe(false)
    expect(ctrl.getViewSnapshot(localCtx, LOCAL_SEL).data?.totals.totalProcessedTokens).toBe(15_000)
    ctrl.dispose()
  })

  it('B4(b): discards late v1 all response after newer single-provider refresh while allowing newer all', async () => {
    const localCtx = makeControllerCatalogContext([])
    const lateAllDeferred = makeDeferred<UsageDashboardQueryResponse>()
    const writtenProviders: string[] = []
    let allCallCount = 0
    const ctrl = mkCtrl(
      {
        isSyncV2Disabled: () => true,
        queryLocalDashboard: vi.fn(async (req) => {
          if (req.provider === 'all') {
            allCallCount += 1
            if (allCallCount === 1) {
              return lateAllDeferred.promise
            }
            return makeV1ProvidersResponse(
              req,
              { codex: 5000, claude: 1000, muse: 1000, opencode: 1000, antigravity: 1000 },
              FIXED_TEST_NOW_MS
            )
          }
          return makeV1ProvidersResponse(req, { codex: 5000 }, FIXED_TEST_NOW_MS)
        }),
        writeReplica: vi.fn(async ({ replica }) => {
          writtenProviders.push(replica.kind === 'v2' ? replica.block.provider : replica.provider)
          return { ok: true as const, value: { evictedBlocks: 0 } }
        })
      },
      []
    )

    // Req#1: v1 all hangs in flight.
    ctrl.ensureSelection(localCtx, LOCAL_SEL)
    await flushMicrotasks()
    expect(allCallCount).toBe(1)

    // Req#2: single-provider codex force refresh completes with 5000 tokens.
    const codexSel = { ...LOCAL_SEL, providerFilter: 'codex' as const }
    ctrl.verifySelection(localCtx, codexSel)
    await flushMicrotasks()
    const entry = ctrl.getHostEntry('local')!
    expect(findCachedV1Response(entry, 'orca', '24h', 'all')).toBeUndefined()
    expect(
      findCachedV1Response(entry, 'orca', '24h', 'codex')?.response.totals.totalProcessedTokens
    ).toBe(5000)
    const writesAfterCodex = [...writtenProviders]

    // Release Req#1 stale all response (5 providers x 1000 = 5000 total).
    lateAllDeferred.resolve(
      makeV1ProvidersResponse(
        { range: '24h', scope: 'orca', provider: 'all', forceRefresh: false },
        { codex: 1000, claude: 1000, muse: 1000, opencode: 1000, antigravity: 1000 },
        FIXED_TEST_NOW_MS
      )
    )
    await flushMicrotasks()

    expect(findCachedV1Response(entry, 'orca', '24h', 'all')).toBeUndefined()
    expect(
      findCachedV1Response(entry, 'orca', '24h', 'codex')?.response.totals.totalProcessedTokens
    ).toBe(5000)
    expect(writtenProviders).toEqual(writesAfterCodex)

    // Opposite: switching back to all issues Req#3 (fetchSeq > codex) and installs fresh 9000 total.
    ctrl.ensureSelection(localCtx, LOCAL_SEL)
    await flushMicrotasks()
    expect(allCallCount).toBe(2)
    expect(
      findCachedV1Response(entry, 'orca', '24h', 'all')?.response.totals.totalProcessedTokens
    ).toBe(9000)
    expect(ctrl.getViewSnapshot(localCtx, LOCAL_SEL).data?.totals.totalProcessedTokens).toBe(9000)
    ctrl.dispose()
  })

  it('B6(c): persists unresolved revoke keys during reconnect-required and erases real SQLite all blocks after auth recovery', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'orca-ud-r3-b6c-'))
    const envA = makeVerifiedRemoteEnv('env-a', 'Mac A', {
      pairingRevision: 1,
      fingerprint: 'aaaa1111bbbb'
    })
    const recoveredCtx = makeControllerCatalogContext([envA], {
      activeOrcaProfileId: 'profile-main',
      orcaProfileAuthStatus: makeEncryptedCloudAuthStatus('profile-main')
    })
    const reconnectCtx = makeControllerCatalogContext([envA], {
      activeOrcaProfileId: 'profile-main',
      orcaProfileAuthStatus: makeReconnectRequiredAuthStatus('profile-main')
    })
    const envADescRecovered = recoveredCtx.environments.find((item) => item.id === envA.id)!
    const envADescReconnect = reconnectCtx.environments.find((item) => item.id === envA.id)!
    const bindingA = resolveHostReplicaBinding(envADescRecovered, recoveredCtx).binding
    expect(bindingA).not.toBeNull()
    expect(resolveHostReplicaBinding(envADescReconnect, reconnectCtx).binding).toBeNull()

    let store = await openRealReplicaStore(tempDir)
    try {
      const tenReplicas: UsageDashboardReplica[] = makeV2ReplicasFromBlocks(
        'ep-remote',
        1,
        mkBlocks(['orca', 'all'], 1000, 'rem')
      )
      expect(tenReplicas).toHaveLength(10)
      store.setAllScopeAdmitted(bindingA!, true)
      for (const replica of tenReplicas) {
        store.writeReplica(bindingA!, replica)
      }
      expect(store.readReplicas(bindingA!)).toHaveLength(10)

      // Cold start under reconnect-required: previously admitted key exists in localStorage, memory is empty.
      window.localStorage.setItem(
        USAGE_DASHBOARD_ALL_ADMITTED_HOSTS_KEY,
        JSON.stringify(['profile-main::fp-aaaa1111bbbb'])
      )
      const coldCtrl = mkCtrl(wireReplicaStoreDeps(() => store))
      expect(coldCtrl.isAllScopeAdmittedForContext(reconnectCtx)).toBe(true)

      const revokeRes = await coldCtrl.revokeAllScope(reconnectCtx)
      expect(revokeRes.ok).toBe(false)
      expect(window.localStorage.getItem(USAGE_DASHBOARD_ALL_ADMITTED_HOSTS_KEY)).toBeNull()
      const pendingRaw = window.localStorage.getItem(USAGE_DASHBOARD_PENDING_ALL_REVOKES_KEY)
      expect(pendingRaw).toContain('profile-main::fp-aaaa1111bbbb')
      expect(coldCtrl.isAllScopeAdmittedForContext(reconnectCtx)).toBe(true)
      const failedView = coldCtrl.getViewSnapshot(reconnectCtx, DEFAULT_SEL)
      expect(failedView.externalScopeRevoked).toBe(false)
      expect(failedView.externalScopeRevokeFailed).toBe(true)
      // SQLite still holds the 5 all blocks until auth recovers.
      expect(
        store.readReplicas(bindingA!).filter((r) => r.kind === 'v2' && r.block.scope === 'all')
      ).toHaveLength(5)
      coldCtrl.dispose()

      // Simulate restart + auth recovery: pending hostKey resolves bindingA and erases all 5 SQLite all blocks.
      const recoveredCtrl = mkCtrl(wireReplicaStoreDeps(() => store))
      recoveredCtrl.attachModal()
      recoveredCtrl.syncCatalog(recoveredCtx)
      await flushMicrotasks()

      expect(window.localStorage.getItem(USAGE_DASHBOARD_PENDING_ALL_REVOKES_KEY)).toBeNull()
      expect(recoveredCtrl.isAllScopeAdmittedForContext(recoveredCtx)).toBe(false)

      // Reopen SQLite from disk to prove durable erasure of all 5 `all` blocks while preserving 5 `orca` blocks.
      store.close()
      store = await openRealReplicaStore(tempDir)
      const remaining = store.readReplicas(bindingA!)
      expect(remaining).toHaveLength(5)
      expect(remaining.filter((r) => r.kind === 'v2' && r.block.scope === 'all')).toHaveLength(0)
      expect(remaining.filter((r) => r.kind === 'v2' && r.block.scope === 'orca')).toHaveLength(5)

      // Opposite: with valid auth, re-admitting and revoking succeeds immediately with ok=true.
      const reAdmit = await recoveredCtrl.admitAllScopeForSelection(recoveredCtx, 'env-a')
      expect(reAdmit.ok).toBe(true)
      for (const replica of tenReplicas.filter((r) => r.kind === 'v2' && r.block.scope === 'all')) {
        store.writeReplica(bindingA!, replica)
      }
      expect(store.readReplicas(bindingA!)).toHaveLength(10)
      const cleanRevoke = await recoveredCtrl.revokeAllScope(recoveredCtx)
      expect(cleanRevoke.ok).toBe(true)
      expect(window.localStorage.getItem(USAGE_DASHBOARD_PENDING_ALL_REVOKES_KEY)).toBeNull()
      expect(
        store.readReplicas(bindingA!).filter((r) => r.kind === 'v2' && r.block.scope === 'all')
      ).toHaveLength(0)
      expect(
        store.readReplicas(bindingA!).filter((r) => r.kind === 'v2' && r.block.scope === 'orca')
      ).toHaveLength(5)
      recoveredCtrl.dispose()
    } finally {
      store.close()
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('B7(a)/(b): isolates non-owner errors, advances stale-rev verify jobs, and fences preflight across close/reopen', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(FIXED_TEST_NOW_MS)
    const localCtx = makeControllerCatalogContext([])
    const rev1Blocks = mkBlocks(['orca', 'all'], 1000, 'b7-r1')
    const rev2Blocks = mkBlocks(['orca', 'all'], 2000, 'b7-r2')

    // Part 1: Non-owner ordinary validate timeout must not overwrite active `verifying` state or clear timer.
    let p1VerifyCalls = 0
    let failOrdinary = false
    const p1Ctrl = mkCtrl(
      {
        now: () => Date.now(),
        syncLocalDashboard: vi.fn(async (req: UsageDashboardSyncRequest) => {
          const scoped = rev1Blocks.filter((b) => req.scopes.includes(b.scope))
          if (req.action === 'verify') {
            p1VerifyCalls += 1
            const state = p1VerifyCalls === 1 ? 'queued' : 'complete'
            return makeV2SyncReply({
              epoch: 'ep-b7a',
              revision: 1,
              blocks: scoped,
              replace: [],
              state: 'unchanged',
              job: { id: req.verifyId ?? 'v', state, retryAfterMs: state === 'queued' ? 250 : 0 }
            })
          }
          if (failOrdinary) {
            throw new Error('Remote usage sync timed out')
          }
          return makeV2SyncReply({ epoch: 'ep-b7a', revision: 1, blocks: scoped })
        })
      },
      []
    )
    p1Ctrl.attachModal()
    p1Ctrl.ensureSelection(localCtx, LOCAL_SEL)
    await flushMicrotasks()

    p1Ctrl.verifySelection(localCtx, LOCAL_SEL)
    await flushMicrotasks()
    const activeId1 = p1Ctrl.getHostEntry('local')?.activeVerifyId
    expect(activeId1).not.toBeNull()
    expect(p1Ctrl.getHostEntry('local')?.freshness).toBe('verifying')

    failOrdinary = true
    p1Ctrl.ensureSelection(localCtx, { ...LOCAL_SEL, scope: 'all' })
    await flushMicrotasks()
    expect(p1Ctrl.getHostEntry('local')?.freshness).toBe('verifying')
    expect(p1Ctrl.getHostEntry('local')?.activeVerifyId).toBe(activeId1)
    expect(p1Ctrl.getHostEntry('local')?.lastError).toBeNull()

    await vi.advanceTimersByTimeAsync(250)
    await flushMicrotasks()
    expect(p1VerifyCalls).toBe(2)
    expect(p1Ctrl.getHostEntry('local')?.activeVerifyId).toBeNull()
    expect(p1Ctrl.getHostEntry('local')?.freshness).toBe('fresh')
    p1Ctrl.dispose()

    // Part 2: Stale-revision verify reply preserves rev2 data while still scheduling & settling verify job.
    const firstVerifyDeferred = makeDeferred<UsageDashboardSyncReply>()
    let p2VerifyCalls = 0
    let p2OrdinaryCalls = 0
    const p2Ctrl = mkCtrl(
      {
        now: () => Date.now(),
        syncLocalDashboard: vi.fn(async (req: UsageDashboardSyncRequest) => {
          if (req.action === 'verify') {
            p2VerifyCalls += 1
            if (p2VerifyCalls === 1) {
              return firstVerifyDeferred.promise
            }
            return makeV2SyncReply({
              epoch: 'ep-b7-stale',
              revision: 1,
              blocks: rev1Blocks.filter((b) => req.scopes.includes(b.scope)),
              replace: [],
              state: 'unchanged',
              job: { id: req.verifyId ?? 'v', state: 'complete', retryAfterMs: 0 }
            })
          }
          p2OrdinaryCalls += 1
          const blocks = (p2OrdinaryCalls === 1 ? rev1Blocks : rev2Blocks).filter((b) =>
            req.scopes.includes(b.scope)
          )
          return makeV2SyncReply({
            epoch: 'ep-b7-stale',
            revision: p2OrdinaryCalls === 1 ? 1 : 2,
            blocks
          })
        })
      },
      []
    )
    p2Ctrl.attachModal()
    p2Ctrl.ensureSelection(localCtx, LOCAL_SEL)
    await flushMicrotasks()

    p2Ctrl.verifySelection(localCtx, LOCAL_SEL)
    const activeId2 = p2Ctrl.getHostEntry('local')?.activeVerifyId
    expect(activeId2).not.toBeNull()

    // Ordinary sync installs same-epoch rev2 while verify rev1 is still in flight.
    p2Ctrl.ensureSelection(localCtx, { ...LOCAL_SEL, scope: 'all' })
    await flushMicrotasks()
    expect(p2Ctrl.getHostEntry('local')?.v2?.publication.revision).toBe(2)

    // Stale rev1 verify reply arrives with job=queued: must keep rev2 AND schedule follow-up poll.
    firstVerifyDeferred.resolve(
      makeV2SyncReply({
        epoch: 'ep-b7-stale',
        revision: 1,
        blocks: rev1Blocks.filter((b) => b.scope === 'orca'),
        replace: [],
        state: 'unchanged',
        job: { id: activeId2!, state: 'queued', retryAfterMs: 200 }
      })
    )
    await flushMicrotasks()
    expect(p2Ctrl.getHostEntry('local')?.v2?.publication.revision).toBe(2)
    expect(p2Ctrl.getHostEntry('local')?.activeVerifyId).toBe(activeId2)
    expect(p2Ctrl.getHostEntry('local')?.freshness).toBe('verifying')

    // Advancing timer fires poll #2 which settles terminal state cleanly (no hanging activeVerifyId).
    await vi.advanceTimersByTimeAsync(200)
    await flushMicrotasks()
    expect(p2VerifyCalls).toBe(2)
    expect(p2Ctrl.getHostEntry('local')?.v2?.publication.revision).toBe(2)
    expect(p2Ctrl.getHostEntry('local')?.activeVerifyId).toBeNull()
    expect(p2Ctrl.getHostEntry('local')?.freshness).toBe('fresh')
    expect(p2Ctrl.getViewSnapshot(localCtx, LOCAL_SEL).isRefreshing).toBe(false)
    p2Ctrl.dispose()

    // Part 3 (B7b): Remote capability preflight during verify is fenced across modal close/reopen.
    const envA = makeVerifiedRemoteEnv('env-a', 'Mac A', {
      pairingRevision: 1,
      fingerprint: 'aaaa1111bbbb'
    })
    const capDeferred = makeDeferred<typeof V2_CAPS>()
    const remoteSyncSpy = vi.fn(async () =>
      makeV2SyncReply({ epoch: 'ep-a', revision: 1, blocks: mkBlocks(['orca'], 1000, 'a') })
    )
    const p3Ctrl = mkCtrl(
      {
        checkRemoteCapabilitiesV2: vi.fn(() => capDeferred.promise),
        syncRemoteDashboard: remoteSyncSpy
      },
      []
    )
    const remoteCtx = makeControllerCatalogContext([envA])
    p3Ctrl.attachModal()
    p3Ctrl.verifySelection(remoteCtx, { ...DEFAULT_SEL, envFilter: 'env-a' })
    p3Ctrl.detachModal()
    p3Ctrl.attachModal()
    capDeferred.resolve(V2_CAPS)
    await flushMicrotasks()
    expect(remoteSyncSpy).not.toHaveBeenCalled()
    expect(p3Ctrl.getHostEntry('env-a')?.activeVerifyId).toBeNull()
    p3Ctrl.dispose()
  })

  it('B9: passive selected-host removal falls back to all in background without waking hosts while user switch uses foreground', async () => {
    const envA = makeVerifiedRemoteEnv('env-a', 'Mac A', {
      pairingRevision: 1,
      fingerprint: 'aaaa1111bbbb'
    })
    const envB = makeVerifiedRemoteEnv('env-b', 'Mac B', {
      pairingRevision: 1,
      fingerprint: 'cccc2222dddd'
    })
    const capCalls: { id: string; opts: { background?: boolean; wake?: boolean } | undefined }[] =
      []
    const syncCalls: { id: string; opts: RemoteSyncCallOptions | undefined }[] = []

    const makeB9Ctrl = () =>
      mkCtrl(
        {
          checkRemoteCapabilitiesV2: vi.fn(async (id, opts) => {
            capCalls.push({ id, opts })
            return V2_CAPS
          }),
          syncRemoteDashboard: vi.fn(async (id, req, opts) => {
            syncCalls.push({ id, opts })
            return makeV2SyncReply({
              epoch: `ep-${id}`,
              revision: 1,
              blocks: mkBlocks(req.scopes, 1000, id)
            })
          })
        },
        []
      )

    useAppStore.setState({
      runtimeEnvironments: [envA, envB],
      runtimeStatusByEnvironmentId: new Map([
        [envA.id, makeVerifiedRuntimeStatus(envA.id, 1)],
        [envB.id, makeVerifiedRuntimeStatus(envB.id, 1)]
      ])
    })
    useUsageDashboardStore.getState().openDashboard({ envFilter: 'env-a', mode: 'tokens' })
    const passiveCtrl = makeB9Ctrl()
    const passiveRender = renderModal(passiveCtrl)
    await act(async () => {
      await flushMicrotasks()
    })
    expect(capCalls.filter((c) => c.id === 'env-b')).toHaveLength(0)

    // Passively remove selected envA from catalog: effectiveEnvFilter falls back to 'all' without waking envB.
    act(() => {
      useAppStore.setState({
        runtimeEnvironments: [envB],
        runtimeStatusByEnvironmentId: new Map([[envB.id, makeVerifiedRuntimeStatus(envB.id, 1)]])
      })
    })
    await act(async () => {
      await flushMicrotasks()
    })

    expect(useUsageDashboardStore.getState().envFilter).toBe('all')
    const envBCapsPassive = capCalls.filter((c) => c.id === 'env-b')
    const envBSyncsPassive = syncCalls.filter((c) => c.id === 'env-b')
    expect(envBCapsPassive.length).toBeGreaterThan(0)
    expect(envBSyncsPassive.length).toBeGreaterThan(0)
    for (const call of envBCapsPassive) {
      expect(call.opts).toEqual({ background: true, wake: false })
    }
    for (const call of envBSyncsPassive) {
      expect(call.opts).toMatchObject({ background: true, wake: false })
    }
    passiveRender.unmount()
    passiveCtrl.dispose()

    // Opposite: explicit user switch from envA to 'all' uses foreground (background:false, wake:true).
    capCalls.length = 0
    syncCalls.length = 0
    useUsageDashboardStore.getState().resetForTests()
    useAppStore.setState({
      runtimeEnvironments: [envA, envB],
      runtimeStatusByEnvironmentId: new Map([
        [envA.id, makeVerifiedRuntimeStatus(envA.id, 1)],
        [envB.id, makeVerifiedRuntimeStatus(envB.id, 1)]
      ])
    })
    useUsageDashboardStore.getState().openDashboard({ envFilter: 'env-a', mode: 'tokens' })
    const userCtrl = makeB9Ctrl()
    const userRender = renderModal(userCtrl)
    await act(async () => {
      await flushMicrotasks()
    })
    expect(capCalls.filter((c) => c.id === 'env-b')).toHaveLength(0)

    act(() => {
      useUsageDashboardStore.getState().setEnvFilter('all')
    })
    await act(async () => {
      await flushMicrotasks()
    })
    expect(capCalls.findLast((c) => c.id === 'env-b')?.opts).toEqual({
      background: false,
      wake: true
    })
    expect(syncCalls.findLast((c) => c.id === 'env-b')?.opts).toMatchObject({
      background: false,
      wake: true
    })
    userRender.unmount()
    userCtrl.dispose()
  })
})
