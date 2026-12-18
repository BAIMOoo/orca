// @vitest-environment happy-dom
import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import type { RuntimeEnvironmentStatus } from '../../../../../shared/remote-runtime/host-status/runtime-host-status'
import type { UsageDashboardReplica } from '../../../../../shared/usage-dashboard/replica-types'
import type {
  UsageDashboardSyncReply,
  UsageDashboardSyncRequest
} from '../../../../../shared/usage-dashboard/sync-types'
import { HOUR_MS } from '../usage-dashboard-buckets'
import type {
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
import { UsageDashboardDataController } from './controller'
import { findCachedV1Response, isHostFreshForSelection } from './host-coverage'
import type { RemoteSyncCallOptions, UsageDashboardControllerDeps } from './types'
import {
  createControllerTestHarness,
  flushControllerMicrotasks as flushMicrotasks,
  makeControllerCatalogContext,
  makeLocalAuthStatus
} from './usage-dashboard-controller-fixtures'
import {
  makeActiveLegacyClaudeSnapshot,
  makeLegacyCodexSnapshot
} from './usage-dashboard-legacy-fixtures'
import {
  installModalWindowApiMock,
  makeDeferred,
  makeModalResponse
} from './usage-dashboard-modal-fixtures'
import {
  FIXED_TEST_NOW_MS,
  makeHostBlocksForScopes,
  makeReportBlock,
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

function makeOfflineStatus(envId: string, pairingRevision = 1): RuntimeEnvironmentStatus {
  return {
    checkedAt: 1,
    status: null,
    snapshot: {
      environmentId: envId,
      pairingRevision,
      sequence: 1,
      checkedAt: 1,
      status: null,
      verification: 'unavailable',
      transport: 'disconnected'
    }
  }
}

function setDocumentHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', { configurable: true, value: hidden })
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: hidden ? 'hidden' : 'visible'
  })
}

function makeMultiProviderV1(
  req: UsageDashboardQueryRequest,
  counts: { readonly codex?: number; readonly claude?: number },
  nowMs: number
): UsageDashboardQueryResponse {
  const base = makeModalResponse(req, (counts.codex ?? 0) + (counts.claude ?? 0))
  const mk = (provider: 'codex' | 'claude', tokens: number) => ({
    ...base.providers[0],
    provider,
    uncachedInputTokens: tokens,
    totalProcessedTokens: tokens
  })
  return {
    ...base,
    generatedAtMs: nowMs,
    providers: [
      ...(counts.codex !== undefined ? [mk('codex', counts.codex)] : []),
      ...(counts.claude !== undefined ? [mk('claude', counts.claude)] : [])
    ]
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

describe('UsageDashboard R2 blocker regression contracts', () => {
  const prevEnvs = useAppStore.getState().runtimeEnvironments
  const prevStatuses = useAppStore.getState().runtimeStatusByEnvironmentId
  const prevProfile = useAppStore.getState().activeOrcaProfileId
  const prevAuth = useAppStore.getState().orcaProfileAuthStatus
  const prevWindowApi: unknown = Reflect.get(window, 'api')

  beforeEach(() => {
    window.localStorage.clear()
    setDocumentHidden(false)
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
    setDocumentHidden(false)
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

  it('closes-remaining-r2-blockers', async () => {
    const localCtx = makeControllerCatalogContext([])
    const envA = makeVerifiedRemoteEnv('env-a', 'Mac A', {
      pairingRevision: 1,
      fingerprint: 'aaaa1111bbbb'
    })
    const selA = { ...DEFAULT_SEL, envFilter: 'env-a' as const }

    // ===== B1: Same 5-tuple runtime restart preserves memory & replica, fences old runtime & revalidates in background =====
    const b1Opts: (RemoteSyncCallOptions | undefined)[] = []
    const b1Evicts: string[] = []
    const lateOldRtReply = makeDeferred<UsageDashboardSyncReply>()
    let b1Calls = 0
    const b1Ctrl = mkCtrl(
      {
        checkRemoteCapabilitiesV2: vi.fn(async () => V2_CAPS),
        syncRemoteDashboard: vi.fn(async (_id, req, opts) => {
          b1Opts.push(opts)
          b1Calls += 1
          if (b1Calls === 2) {
            return lateOldRtReply.promise
          }
          const tokens = opts?.expectedRuntimeId === 'rt-env-a-new' ? 2400 : 2000
          return makeV2SyncReply({
            epoch: 'ep-a',
            revision: b1Calls,
            blocks: mkBlocks(req.scopes, tokens, `a-${b1Calls}`)
          })
        }),
        evictReplicaHost: vi.fn(async (req) => {
          b1Evicts.push(req.hostIdentity)
          return { ok: true as const, value: { clearedBlocks: 5, clearedHosts: 1 } }
        })
      },
      []
    )
    const b1Ctx1 = makeControllerCatalogContext([envA])
    b1Ctrl.attachModal()
    b1Ctrl.ensureSelection(b1Ctx1, selA)
    await flushMicrotasks()
    expect(b1Ctrl.getViewSnapshot(b1Ctx1, selA).data?.totals.totalProcessedTokens).toBe(10_000)

    b1Ctrl.verifySelection(b1Ctx1, selA)
    await flushMicrotasks()
    expect(b1Opts.at(-1)?.expectedRuntimeId).toBe('rt-env-a')
    const restartedStatus = makeVerifiedRuntimeStatus(envA.id, 1)
    restartedStatus.status = { ...restartedStatus.status!, runtimeId: 'rt-env-a-new' }
    restartedStatus.snapshot = { ...restartedStatus.snapshot!, status: restartedStatus.status }
    const b1CtxRestarted = { ...b1Ctx1, runtimeStatuses: new Map([[envA.id, restartedStatus]]) }
    const genBefore = b1Ctrl.getHostEntry('env-a')!.requestGen
    b1Ctrl.syncCatalog(b1CtxRestarted)
    expect(b1Evicts).toEqual([])
    expect(b1Ctrl.getHostEntry('env-a')?.v2).not.toBeNull()
    expect(b1Ctrl.getHostEntry('env-a')!.requestGen).toBeGreaterThan(genBefore)
    expect(b1Ctrl.getViewSnapshot(b1CtxRestarted, selA).hasData).toBe(true)
    await flushMicrotasks()
    expect(b1Opts.at(-1)).toMatchObject({
      background: true,
      wake: false,
      expectedRuntimeId: 'rt-env-a-new'
    })
    expect(b1Ctrl.getViewSnapshot(b1CtxRestarted, selA).data?.totals.totalProcessedTokens).toBe(
      12_000
    )

    lateOldRtReply.resolve(
      makeV2SyncReply({ epoch: 'ep-a', revision: 99, blocks: mkBlocks(['orca'], 111, 'stale-rt') })
    )
    await flushMicrotasks()
    expect(b1Ctrl.getViewSnapshot(b1CtxRestarted, selA).data?.totals.totalProcessedTokens).toBe(
      12_000
    )

    // Opposite: pairingRevision bump still evicts memory & SQLite.
    const b1CtxRePaired = makeControllerCatalogContext([
      makeVerifiedRemoteEnv('env-a', 'Mac A', { pairingRevision: 2, fingerprint: 'aaaa1111bbbb' })
    ])
    b1Ctrl.syncCatalog(b1CtxRePaired)
    await flushMicrotasks()
    expect(b1Ctrl.getHostEntry('env-a')?.v2).toBeNull()
    expect(b1Evicts).toContain('fp-aaaa1111bbbb')
    b1Ctrl.dispose()

    // ===== B2: Same-epoch lower-revision reset unconditionally rejected; new-epoch reset accepted =====
    const delayedOrcaReset = makeDeferred<UsageDashboardSyncReply>()
    const b2WrittenRevs: number[] = []
    let b2NewEpoch = false
    const b2Ctrl = mkCtrl(
      {
        syncLocalDashboard: vi.fn(async (req: UsageDashboardSyncRequest) => {
          if (b2NewEpoch) {
            return makeV2SyncReply({
              epoch: 'ep-b2-next',
              revision: 1,
              state: 'reset',
              blocks: mkBlocks(req.scopes, 4000, 'next')
            })
          }
          if (req.scopes.length === 1 && req.scopes[0] === 'orca') {
            return delayedOrcaReset.promise
          }
          return makeV2SyncReply({
            epoch: 'ep-b2',
            revision: 2,
            state: 'reset',
            blocks: mkBlocks(['orca', 'all'], 2000, 'r2')
          })
        }),
        writeReplica: vi.fn(async (req) => {
          if (req.replica.kind === 'v2') {
            b2WrittenRevs.push(req.replica.publication.revision)
          }
          return { ok: true as const, value: { evictedBlocks: 0 } }
        })
      },
      []
    )
    b2Ctrl.ensureSelection(localCtx, LOCAL_SEL)
    b2Ctrl.ensureSelection(localCtx, { ...LOCAL_SEL, scope: 'all' })
    await flushMicrotasks()
    expect(b2Ctrl.getHostEntry('local')?.v2?.publication).toMatchObject({
      epoch: 'ep-b2',
      revision: 2
    })
    expect(b2Ctrl.getHostEntry('local')?.v2?.blocks.size).toBe(10)

    delayedOrcaReset.resolve(
      makeV2SyncReply({
        epoch: 'ep-b2',
        revision: 1,
        state: 'reset',
        blocks: mkBlocks(['orca'], 500, 'r1-late')
      })
    )
    await flushMicrotasks()
    expect(b2Ctrl.getHostEntry('local')?.v2?.publication).toMatchObject({
      epoch: 'ep-b2',
      revision: 2
    })
    expect(b2Ctrl.getHostEntry('local')?.v2?.blocks.size).toBe(10)
    expect(b2WrittenRevs).not.toContain(1)

    b2NewEpoch = true
    b2Ctrl.verifySelection(localCtx, LOCAL_SEL)
    await flushMicrotasks()
    expect(b2Ctrl.getHostEntry('local')?.v2?.publication).toMatchObject({
      epoch: 'ep-b2-next',
      revision: 1
    })
    b2Ctrl.dispose()

    // ===== B3: Normal single-provider patch persists full 5/5 set under rev 2 so cold restart recovers 5/5 =====
    const fakeSqlite = new Map<string, UsageDashboardReplica>()
    const b3Rev1 = mkBlocks(['orca'], 1000, 'b3r1')
    const b3CodexV2 = makeReportBlock({
      scope: 'orca',
      provider: 'codex',
      version: 'b3r2-codex',
      baseTokens: 2500
    })
    const b3Rev2All = b3Rev1.map((b) => (b.provider === 'codex' ? b3CodexV2 : b))
    let b3Now = FIXED_TEST_NOW_MS
    let b3Calls = 0
    const b3Writer = mkCtrl(
      {
        now: () => b3Now,
        syncLocalDashboard: vi.fn(async () =>
          (b3Calls += 1) === 1
            ? makeV2SyncReply({ epoch: 'ep-b3', revision: 1, blocks: b3Rev1, state: 'reset' })
            : makeV2SyncReply({
                epoch: 'ep-b3',
                revision: 2,
                blocks: b3Rev2All,
                replace: [b3CodexV2],
                state: 'patch'
              })
        ),
        writeReplica: vi.fn(async (req) => {
          if (req.replica.kind === 'v2') {
            fakeSqlite.set(`${req.replica.block.scope}:${req.replica.block.provider}`, req.replica)
          }
          return { ok: true as const, value: { evictedBlocks: 0 } }
        })
      },
      []
    )
    b3Writer.ensureSelection(localCtx, LOCAL_SEL)
    await flushMicrotasks()
    b3Now += 20_000
    b3Writer.ensureSelection(localCtx, LOCAL_SEL)
    await flushMicrotasks()
    expect(fakeSqlite.size).toBe(5)
    b3Writer.dispose()

    const b3Restart = mkCtrl(
      {
        now: () => b3Now,
        readReplicas: vi.fn(async () => ({ ok: true as const, value: [...fakeSqlite.values()] })),
        syncLocalDashboard: vi.fn(() => new Promise<UsageDashboardSyncReply>(() => undefined))
      },
      []
    )
    b3Restart.ensureSelection(localCtx, LOCAL_SEL)
    await flushMicrotasks()
    const b3Snap = b3Restart.getViewSnapshot(localCtx, LOCAL_SEL)
    expect(b3Restart.getHostEntry('local')?.v2?.publication.revision).toBe(2)
    expect(b3Restart.getHostEntry('local')?.v2?.blocks.size).toBe(5)
    expect(b3Snap).toMatchObject({ coveredHostCount: 1, isPartialCoverage: false })
    expect(b3Snap.data?.totals.totalProcessedTokens).toBe(6_500)
    b3Restart.dispose()

    // ===== B4a: Multi-host cross-hour stale window excluded from current sum; all-stale shows Previous window =====
    const nextHourMs = FIXED_TEST_NOW_MS + HOUR_MS
    let b4Now = nextHourMs
    let remoteHourMs = FIXED_TEST_NOW_MS
    const b4MultiCtx = makeControllerCatalogContext([envA])
    const b4MultiCtrl = mkCtrl(
      {
        now: () => b4Now,
        checkRemoteCapabilitiesV2: vi.fn(async () => V2_CAPS),
        syncLocalDashboard: vi.fn(async () =>
          makeV2SyncReply({
            epoch: 'ep-loc',
            revision: 1,
            asOfMs: nextHourMs,
            blocks: mkBlocks(['orca'], 1000, 'loc', nextHourMs)
          })
        ),
        syncRemoteDashboard: vi.fn(async () =>
          makeV2SyncReply({
            epoch: 'ep-rem',
            revision: remoteHourMs === nextHourMs ? 2 : 1,
            asOfMs: remoteHourMs,
            blocks: mkBlocks(['orca'], 1800, `rem-${remoteHourMs}`, remoteHourMs)
          })
        )
      },
      []
    )
    b4MultiCtrl.ensureSelection(b4MultiCtx, DEFAULT_SEL)
    await flushMicrotasks()
    const mixedSnap = b4MultiCtrl.getViewSnapshot(b4MultiCtx, DEFAULT_SEL)
    expect(mixedSnap.data?.totals.totalProcessedTokens).toBe(5_000)
    expect(mixedSnap).toMatchObject({
      coveredHostCount: 1,
      totalTargetHostCount: 2,
      isPartialCoverage: true,
      isStale: true,
      isStaleWindow: false
    })
    expect(mixedSnap.pendingHostLabels).toContain('Mac A')

    b4Now = nextHourMs + HOUR_MS
    const allPrevSnap = b4MultiCtrl.getViewSnapshot(b4MultiCtx, DEFAULT_SEL)
    expect(allPrevSnap.data?.totals.totalProcessedTokens).toBe(14_000)
    expect(allPrevSnap.isStaleWindow).toBe(true)

    b4Now = nextHourMs
    remoteHourMs = nextHourMs
    b4MultiCtrl.verifySelection(b4MultiCtx, selA)
    await flushMicrotasks()
    const bothCur = b4MultiCtrl.getViewSnapshot(b4MultiCtx, DEFAULT_SEL)
    expect(bothCur.data?.totals.totalProcessedTokens).toBe(14_000)
    expect(bothCur).toMatchObject({
      coveredHostCount: 2,
      isPartialCoverage: false,
      isStaleWindow: false
    })
    b4MultiCtrl.dispose()

    // ===== B4b: v1 single-provider refresh wins over older all cache & invalidates stale all =====
    let v1CodexTokens = 1000
    let v1Now = FIXED_TEST_NOW_MS
    const b4V1Ctrl = mkCtrl(
      {
        isSyncV2Disabled: () => true,
        now: () => v1Now,
        queryLocalDashboard: vi.fn(async (req) =>
          makeMultiProviderV1(
            req,
            req.provider === 'codex'
              ? { codex: v1CodexTokens }
              : { codex: v1CodexTokens, claude: 1000 },
            v1Now
          )
        )
      },
      []
    )
    b4V1Ctrl.ensureSelection(localCtx, LOCAL_SEL)
    await flushMicrotasks()
    expect(b4V1Ctrl.getViewSnapshot(localCtx, LOCAL_SEL).data?.totals.totalProcessedTokens).toBe(
      2000
    )

    v1CodexTokens = 5000
    v1Now += 1000
    const localCodexSel = { ...LOCAL_SEL, providerFilter: 'codex' as const }
    b4V1Ctrl.verifySelection(localCtx, localCodexSel)
    await flushMicrotasks()
    expect(
      b4V1Ctrl.getViewSnapshot(localCtx, localCodexSel).data?.totals.totalProcessedTokens
    ).toBe(5000)
    expect(isHostFreshForSelection(b4V1Ctrl.getHostEntry('local')!, LOCAL_SEL, v1Now)).toBe(false)
    expect(b4V1Ctrl.getViewSnapshot(localCtx, LOCAL_SEL).data).toBeNull()

    b4V1Ctrl.ensureSelection(localCtx, LOCAL_SEL)
    await flushMicrotasks()
    expect(b4V1Ctrl.getViewSnapshot(localCtx, LOCAL_SEL).data?.totals.totalProcessedTokens).toBe(
      6000
    )
    const v1Entry = b4V1Ctrl.getHostEntry('local')!
    const allV1 = v1Entry.v1Responses.get('orca:24h:all')!
    v1Entry.v1Responses.set('orca:24h:codex', {
      ...allV1,
      providerCoverage: 'codex',
      fetchSeq: allV1.fetchSeq + 1,
      verifiedAtMs: allV1.verifiedAtMs + 500
    })
    expect(findCachedV1Response(v1Entry, 'orca', '24h', 'codex')?.providerCoverage).toBe('codex')
    b4V1Ctrl.dispose()

    // ===== B4c: Legacy cross-day single-provider refresh drops old-day sibling & keeps per-provider timestamps =====
    let legacyNow = FIXED_TEST_NOW_MS
    let legacyDay = '2026-12-15'
    let legacyCodexAmt = 2000
    const b4LegacyCtrl = mkCtrl(
      {
        isSyncV2Disabled: () => true,
        now: () => legacyNow,
        queryLocalDashboard: vi.fn(async () => null),
        queryLocalLegacy: vi.fn(async (req) => {
          const codex = makeLegacyCodexSnapshot({
            day: legacyDay,
            sessions: 2,
            inputTokens: legacyCodexAmt,
            costUsd: 2
          })
          return req.provider === 'codex'
            ? { codex }
            : { claude: makeActiveLegacyClaudeSnapshot(legacyDay, 1000), codex }
        })
      },
      []
    )
    const legacyAllSel = { ...LOCAL_SEL, range: '7d' as const }
    const legacyCodexSel = { ...legacyAllSel, providerFilter: 'codex' as const }
    b4LegacyCtrl.ensureSelection(localCtx, legacyAllSel)
    await flushMicrotasks()
    const tDay1 = legacyNow

    legacyNow += 300_000
    legacyCodexAmt = 2500
    b4LegacyCtrl.verifySelection(localCtx, legacyCodexSel)
    await flushMicrotasks()
    const legGroup = b4LegacyCtrl.getHostEntry('local')?.legacySnapshots.get('orca:7d')
    expect(legGroup?.providerMeta.claude?.verifiedAtMs).toBe(tDay1)
    expect(legGroup?.providerMeta.codex?.verifiedAtMs).toBe(legacyNow)

    legacyNow = FIXED_TEST_NOW_MS + 24 * HOUR_MS
    legacyDay = '2026-12-16'
    legacyCodexAmt = 3000
    b4LegacyCtrl.verifySelection(localCtx, legacyCodexSel)
    await flushMicrotasks()
    const day2Snap = b4LegacyCtrl.getViewSnapshot(localCtx, legacyAllSel)
    expect(day2Snap.data?.totals.totalProcessedTokens).toBe(3000)
    expect(day2Snap).toMatchObject({ coveredHostCount: 0, isPartialCoverage: true })
    expect(
      isHostFreshForSelection(b4LegacyCtrl.getHostEntry('local')!, legacyAllSel, legacyNow)
    ).toBe(false)
    b4LegacyCtrl.dispose()

    // ===== B6a + B6b: Clear-cache body matches pending/failure/success & offline remote keeps Revoke button =====
    const clearDeferred = makeDeferred<{ ok: false; reason: 'busy' }>()
    let clearAttempt = 0
    const b6RevokeCalls: { target: string; hostIdentity?: string; admitted: boolean }[] = []
    window.localStorage.setItem(
      USAGE_DASHBOARD_ALL_ADMITTED_HOSTS_KEY,
      JSON.stringify(['profile-main::fp-aaaa1111bbbb'])
    )
    useAppStore.setState({
      runtimeEnvironments: [envA],
      runtimeStatusByEnvironmentId: new Map([[envA.id, makeOfflineStatus(envA.id, 1)]])
    })
    const b6UiCtrl = mkCtrl({
      clearReplicaCache: vi.fn(() =>
        (clearAttempt += 1) === 1
          ? clearDeferred.promise
          : Promise.resolve({ ok: true as const, value: { clearedBlocks: 5, clearedHosts: 1 } })
      ),
      setAllScopeAdmitted: vi.fn(async (req) => {
        b6RevokeCalls.push({
          target: req.target,
          hostIdentity: req.target === 'replica' ? req.binding.hostIdentity : undefined,
          admitted: req.admitted
        })
        return { ok: true as const, value: null }
      })
    })
    useUsageDashboardStore.getState().openDashboard({ envFilter: 'all', mode: 'tokens' })
    const b6Render = renderModal(b6UiCtrl)
    await waitFor(() => expect(screen.getByTestId('usage-hero-total')).toBeTruthy())

    fireEvent.click(screen.getByTestId('usage-dashboard-revoke-all-scope-btn'))
    await waitFor(() =>
      expect(
        b6RevokeCalls.some(
          (c) => c.target === 'replica' && c.hostIdentity === 'fp-aaaa1111bbbb' && !c.admitted
        )
      ).toBe(true)
    )
    expect(window.localStorage.getItem(USAGE_DASHBOARD_ALL_ADMITTED_HOSTS_KEY)).toBeNull()

    fireEvent.click(screen.getByTestId('usage-dashboard-clear-cache-btn'))
    expect(screen.queryByTestId('usage-hero-total')).toBeNull()
    expect(screen.getByTestId('usage-dashboard-cache-clearing-empty')).toBeTruthy()
    expect(screen.queryByText(/Local usage cache cleared/i)).toBeNull()

    await act(async () => {
      clearDeferred.resolve({ ok: false, reason: 'busy' })
    })
    await waitFor(() =>
      expect(screen.getByTestId('usage-dashboard-cache-clear-failed-empty')).toBeTruthy()
    )
    expect(screen.getByTestId('usage-dashboard-cache-clear-error')).toBeTruthy()
    expect(screen.queryByText(/Local usage cache cleared/i)).toBeNull()

    fireEvent.click(screen.getByTestId('usage-dashboard-clear-cache-btn'))
    await waitFor(() =>
      expect(screen.getByTestId('usage-dashboard-cache-cleared-empty')).toBeTruthy()
    )
    expect(screen.getByTestId('usage-dashboard-cache-cleared-feedback')).toBeTruthy()
    b6Render.unmount()
    b6UiCtrl.dispose()

    // ===== B6c: Failed revoke persists fail-closed state across restart & auto-resumes cleanup =====
    window.localStorage.clear()
    const b6Ctx = makeControllerCatalogContext([envA])
    const b6FailCtrl = mkCtrl({
      setAllScopeAdmitted: vi.fn(async (req) =>
        !req.admitted
          ? { ok: false as const, reason: 'worker-failed' as const }
          : { ok: true as const, value: null }
      )
    })
    b6FailCtrl.ensureSelection(b6Ctx, { ...DEFAULT_SEL, scope: 'all' })
    await flushMicrotasks()
    expect((await b6FailCtrl.revokeAllScope(b6Ctx)).ok).toBe(false)
    expect(window.localStorage.getItem(USAGE_DASHBOARD_ALL_ADMITTED_HOSTS_KEY)).toBeNull()
    expect(window.localStorage.getItem(USAGE_DASHBOARD_PENDING_ALL_REVOKES_KEY)).toContain(
      'fp-aaaa1111bbbb'
    )
    b6FailCtrl.dispose()

    const resumedRevokes: string[] = []
    const staleAllReplicas = makeV2ReplicasFromBlocks(
      'ep-st',
      1,
      mkBlocks(['orca', 'all'], 1000, 'st')
    )
    const b6RestartCtrl = mkCtrl({
      readReplicas: vi.fn(async () => ({ ok: true as const, value: staleAllReplicas })),
      syncLocalDashboard: vi.fn(() => new Promise<UsageDashboardSyncReply>(() => undefined)),
      setAllScopeAdmitted: vi.fn(async (req) => {
        if (!req.admitted) {
          resumedRevokes.push(
            req.target === 'replica' ? `replica:${req.binding.hostIdentity}` : 'local'
          )
        }
        return { ok: true as const, value: null }
      })
    })
    b6RestartCtrl.ensureSelection(b6Ctx, LOCAL_SEL)
    await flushMicrotasks()
    expect(b6RestartCtrl.isHostAllScopeAdmitted(b6RestartCtrl.getHostEntry('local')!)).toBe(false)
    expect(b6RestartCtrl.getHostEntry('local')?.v2?.blocks.has('all:codex')).toBe(false)
    expect(resumedRevokes).toEqual(expect.arrayContaining(['local', 'replica:fp-aaaa1111bbbb']))
    expect(window.localStorage.getItem(USAGE_DASHBOARD_PENDING_ALL_REVOKES_KEY)).toBeNull()
    expect(b6RestartCtrl.isAllScopeAdmittedForContext(b6Ctx)).toBe(false)
    b6RestartCtrl.dispose()

    // ===== B7: Normal sync never cancels verify timer; close+reopen & revoke clear verify cleanly =====
    vi.useFakeTimers()
    vi.setSystemTime(FIXED_TEST_NOW_MS)
    const b7Blocks = mkBlocks(['orca', 'all'], 1000, 'b7')
    let b7VerifyCalls = 0
    let b7NormalCalls = 0
    let b7Deferred: ReturnType<typeof makeDeferred<UsageDashboardSyncReply>> | null = null
    let b7AlwaysQueue = false
    const b7Ctrl = mkCtrl(
      {
        now: () => Date.now(),
        syncLocalDashboard: vi.fn(async (req: UsageDashboardSyncRequest) => {
          const scoped = b7Blocks.filter((b) => req.scopes.includes(b.scope))
          if (req.action === 'verify') {
            b7VerifyCalls += 1
            if (b7Deferred) {
              return b7Deferred.promise
            }
            const state = b7AlwaysQueue || b7VerifyCalls === 1 ? 'queued' : 'complete'
            return makeV2SyncReply({
              epoch: 'ep-b7',
              revision: 1,
              blocks: scoped,
              replace: [],
              state: 'unchanged',
              job: { id: req.verifyId ?? 'v', state, retryAfterMs: state === 'queued' ? 250 : 0 }
            })
          }
          b7NormalCalls += 1
          const knownKeys = new Set(
            (req.known?.blocks ?? []).map((b) => `${b.scope}:${b.provider}`)
          )
          const missing = scoped.filter((b) => !knownKeys.has(`${b.scope}:${b.provider}`))
          return makeV2SyncReply({
            epoch: 'ep-b7',
            revision: 1,
            blocks: scoped,
            replace: missing,
            state: req.known ? (missing.length > 0 ? 'patch' : 'unchanged') : 'reset'
          })
        })
      },
      []
    )
    b7Ctrl.attachModal()
    b7Ctrl.ensureSelection(localCtx, LOCAL_SEL)
    await flushMicrotasks()
    expect(b7NormalCalls).toBe(1)

    b7Ctrl.verifySelection(localCtx, LOCAL_SEL)
    await flushMicrotasks()
    const activeId = b7Ctrl.getHostEntry('local')?.activeVerifyId
    expect(activeId).not.toBeNull()
    vi.advanceTimersByTime(100)
    b7Ctrl.ensureSelection(localCtx, { ...LOCAL_SEL, scope: 'all' })
    await flushMicrotasks()
    expect(b7NormalCalls).toBe(2)
    expect(b7Ctrl.getHostEntry('local')?.activeVerifyId).toBe(activeId)
    expect(b7Ctrl.getHostEntry('local')?.freshness).toBe('verifying')
    await vi.advanceTimersByTimeAsync(250)
    await flushMicrotasks()
    expect(b7VerifyCalls).toBe(2)
    expect(b7Ctrl.getHostEntry('local')?.activeVerifyId).toBeNull()
    expect(b7Ctrl.getViewSnapshot(localCtx, LOCAL_SEL).isRefreshing).toBe(false)

    b7Deferred = makeDeferred<UsageDashboardSyncReply>()
    b7Ctrl.verifySelection(localCtx, LOCAL_SEL)
    b7Ctrl.detachModal()
    b7Ctrl.attachModal()
    const callsAfterReopen = b7VerifyCalls
    b7Deferred.resolve(
      makeV2SyncReply({
        epoch: 'ep-b7',
        revision: 1,
        blocks: b7Blocks,
        replace: [],
        state: 'unchanged',
        job: { id: 'late-vrf', state: 'queued', retryAfterMs: 200 }
      })
    )
    b7Deferred = null
    await flushMicrotasks()
    expect(b7Ctrl.getHostEntry('local')?.activeVerifyId).toBeNull()
    expect(b7Ctrl.getHostEntry('local')?.freshness).not.toBe('verifying')
    expect(b7Ctrl.getViewSnapshot(localCtx, LOCAL_SEL).isRefreshing).toBe(false)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(b7VerifyCalls).toBe(callsAfterReopen)

    b7AlwaysQueue = true
    b7Ctrl.verifySelection(localCtx, { ...LOCAL_SEL, scope: 'all' })
    await flushMicrotasks()
    expect(b7Ctrl.getHostEntry('local')?.activeVerifyId).not.toBeNull()
    const callsBeforeRevoke = b7VerifyCalls
    await b7Ctrl.revokeAllScope(localCtx)
    expect(b7Ctrl.getHostEntry('local')?.activeVerifyId).toBeNull()
    expect(b7Ctrl.getHostEntry('local')?.freshness).not.toBe('verifying')
    expect(b7Ctrl.getViewSnapshot(localCtx, LOCAL_SEL).isRefreshing).toBe(false)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(b7VerifyCalls).toBe(callsBeforeRevoke)
    b7Ctrl.dispose()
    vi.useRealTimers()

    // ===== B9: Passive catalogContext uses background/wake=false; document.hidden pauses all effects & timers =====
    vi.useFakeTimers({ shouldAdvanceTime: false })
    vi.setSystemTime(FIXED_TEST_NOW_MS)
    const envB = makeVerifiedRemoteEnv('env-b', 'Mac B', {
      pairingRevision: 1,
      fingerprint: 'cccc2222dddd'
    })
    const b9CapCalls: { id: string; opts: { background?: boolean; wake?: boolean } | undefined }[] =
      []
    const b9SyncCalls: { id: string; opts: RemoteSyncCallOptions | undefined }[] = []
    let b9Building = false
    const b9Ctrl = mkCtrl(
      {
        now: () => Date.now(),
        checkRemoteCapabilitiesV2: vi.fn(async (id, opts) => {
          b9CapCalls.push({ id, opts })
          return V2_CAPS
        }),
        syncRemoteDashboard: vi.fn(async (id, req, opts) => {
          b9SyncCalls.push({ id, opts })
          return b9Building
            ? makeV2SyncReply({ epoch: 'building', revision: 0, blocks: [], state: 'building' })
            : makeV2SyncReply({
                epoch: `ep-${id}`,
                revision: 1,
                blocks: mkBlocks(req.scopes, 1000, id, Date.now()),
                asOfMs: Date.now()
              })
        })
      },
      []
    )
    useAppStore.setState({
      runtimeEnvironments: [envA, envB],
      runtimeStatusByEnvironmentId: new Map([
        [envA.id, makeOfflineStatus(envA.id, 1)],
        [envB.id, makeOfflineStatus(envB.id, 1)]
      ])
    })
    useUsageDashboardStore.getState().openDashboard({ envFilter: 'all', mode: 'tokens' })
    const b9Render = renderModal(b9Ctrl)
    await act(async () => {
      await flushMicrotasks()
    })
    expect(b9CapCalls).toHaveLength(0)

    act(() => {
      useAppStore.setState({
        runtimeStatusByEnvironmentId: new Map([
          [envA.id, makeVerifiedRuntimeStatus(envA.id, 1)],
          [envB.id, makeOfflineStatus(envB.id, 1)]
        ])
      })
    })
    await act(async () => {
      await flushMicrotasks()
    })
    expect(b9CapCalls.at(-1)).toEqual({ id: 'env-a', opts: { background: true, wake: false } })
    expect(b9SyncCalls.at(-1)?.opts).toMatchObject({ background: true, wake: false })

    // Opposite: manual user refresh click uses foreground verify (background:false, wake:true).
    fireEvent.click(screen.getByRole('button', { name: 'Refresh usage data' }))
    await act(async () => {
      await flushMicrotasks()
    })
    expect(b9SyncCalls.at(-1)?.opts).toMatchObject({ background: false, wake: true })

    // Hidden tab pauses passive catalog updates, 25s poll, and building retry timers.
    b9Building = true
    b9Ctrl.verifySelection(makeControllerCatalogContext([envA]), selA)
    await act(async () => {
      await flushMicrotasks()
    })
    setDocumentHidden(true)
    const capHidden = b9CapCalls.length
    const syncHidden = b9SyncCalls.length
    act(() => {
      useAppStore.setState({
        runtimeStatusByEnvironmentId: new Map([
          [envA.id, makeVerifiedRuntimeStatus(envA.id, 1)],
          [envB.id, makeVerifiedRuntimeStatus(envB.id, 1)]
        ])
      })
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
      await flushMicrotasks()
    })
    expect(b9CapCalls.length).toBe(capHidden)
    expect(b9SyncCalls.length).toBe(syncHidden)

    // Visibility restoration resumes paused tasks & gentle background revalidation with background:true, wake:false.
    b9Building = false
    setDocumentHidden(false)
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
      await flushMicrotasks()
    })
    expect(b9SyncCalls.length).toBeGreaterThan(syncHidden)
    for (const call of b9SyncCalls.slice(syncHidden)) {
      expect(call.opts).toMatchObject({ background: true, wake: false })
    }
    b9Render.unmount()
    b9Ctrl.dispose()
  })
})
