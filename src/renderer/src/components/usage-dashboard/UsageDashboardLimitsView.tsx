import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '@/store/index'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  applyOwnerAccountsSnapshot,
  currentOwnerAccountsStream,
  readOwnerAccounts,
  subscribeOwnerAccounts,
  type OwnerAccountsState
} from '@/runtime/provider-accounts/observations/owner-accounts-stream'
import type { ProviderAccountsSnapshot } from '@/runtime/provider-accounts/observations/runtime-provider-accounts-client'
import { ProviderIcon } from '@/components/status-bar/usage/provider-usage-panel'
import { useResetCountdownClock } from '@/components/status-bar/usage/useResetCountdownClock'
import {
  isUsageDashboardHostReachable,
  resolveEffectiveEnvFilter,
  type UsageDashboardEnvironmentDescriptor
} from './usage-dashboard-environments'
import {
  buildLimitsEnvironmentGroups,
  buildRemoteLimitsSource,
  collectLimitsResetTimestamps,
  type HostLimitsRefreshState,
  type LimitsEnvironmentSource
} from './usage-dashboard-limits-model'
import type {
  UsageDashboardEnvFilter,
  UsageDashboardProviderFilter,
  UsageDashboardRefreshRequest
} from './usage-dashboard-store'

// Align with status-bar explicit remote usage refresh timeout (use-owner-usage-rate-limits.ts).
const REMOTE_LIMITS_REFRESH_TIMEOUT_MS = 30_000

function defaultRefreshRemoteLimits(environmentId: string): Promise<ProviderAccountsSnapshot> {
  return callRuntimeRpc<ProviderAccountsSnapshot>(
    { kind: 'environment', environmentId },
    'accounts.list',
    { refreshUsage: true },
    { timeoutMs: REMOTE_LIMITS_REFRESH_TIMEOUT_MS }
  )
}

function errorDetailOf(error: unknown): string {
  return error instanceof Error && error.message.trim().length > 0 ? error.message : String(error)
}

export type UsageDashboardLimitsViewProps = {
  readonly environments: readonly UsageDashboardEnvironmentDescriptor[]
  readonly envFilter: UsageDashboardEnvFilter
  readonly providerFilter: UsageDashboardProviderFilter
  readonly refreshRequest?: UsageDashboardRefreshRequest | null
  readonly onConsumeRefreshRequest?: (id: number) => void
  readonly onLoadingChange?: (loading: boolean) => void
  /** Optional test/caller override for deterministic limits rendering without live store/RPC. */
  readonly sourcesOverride?: readonly LimitsEnvironmentSource[]
  /** Optional test override for explicit remote force-refresh RPC. */
  readonly refreshRemoteLimits?: (environmentId: string) => Promise<ProviderAccountsSnapshot>
}

export const UsageDashboardLimitsView = React.memo(function UsageDashboardLimitsView({
  environments,
  envFilter,
  providerFilter,
  refreshRequest = null,
  onConsumeRefreshRequest,
  onLoadingChange,
  sourcesOverride,
  refreshRemoteLimits
}: UsageDashboardLimitsViewProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const localRateLimits = useAppStore((s) => s.rateLimits)
  const [ownerStates, setOwnerStates] = useState<
    Readonly<Record<string, OwnerAccountsState | null>>
  >({})
  const [localRefresh, setLocalRefresh] = useState<HostLimitsRefreshState>({
    refreshing: false,
    error: null
  })
  const [remoteRefreshes, setRemoteRefreshes] = useState<
    Readonly<Record<string, HostLimitsRefreshState>>
  >({})
  const mountedRef = useRef(true)
  const handledRefreshIdRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const effectiveEnvFilter = useMemo(
    () => resolveEffectiveEnvFilter(envFilter, environments),
    [envFilter, environments]
  )

  const selectedEnvironments = useMemo(
    () =>
      effectiveEnvFilter === 'all'
        ? environments.filter((env) => isUsageDashboardHostReachable(env))
        : environments.filter((env) => env.id === effectiveEnvFilter),
    [environments, effectiveEnvFilter]
  )

  const selectedHasLocal = useMemo(
    () => selectedEnvironments.some((env) => env.kind === 'local'),
    [selectedEnvironments]
  )

  const reachableRemoteEnvironments = useMemo(
    () =>
      selectedEnvironments.filter(
        (env) => env.kind === 'remote' && isUsageDashboardHostReachable(env)
      ),
    [selectedEnvironments]
  )

  const remoteEnvIdsKey = useMemo(
    () => reachableRemoteEnvironments.map((env) => env.id).join('\u0000'),
    [reachableRemoteEnvironments]
  )

  // Subscribe to each selected remote's live accounts stream (no implicit forced accounts.list on mount).
  useEffect(() => {
    if (sourcesOverride || remoteEnvIdsKey.length === 0) {
      return
    }
    const ids = remoteEnvIdsKey.split('\u0000')
    setOwnerStates((prev) => {
      const next: Record<string, OwnerAccountsState | null> = { ...prev }
      for (const id of ids) {
        next[id] = readOwnerAccounts(id)
      }
      return next
    })
    const unsubscribes = ids.map((id) =>
      subscribeOwnerAccounts(id, () => {
        if (mountedRef.current) {
          setOwnerStates((prev) => ({ ...prev, [id]: readOwnerAccounts(id) }))
        }
      })
    )
    return () => {
      unsubscribes.forEach((unsubscribe) => unsubscribe())
    }
  }, [remoteEnvIdsKey, sourcesOverride])

  // Explicit user-initiated refresh: refresh ONLY currently selected hosts, independently per host.
  useEffect(() => {
    if (
      !refreshRequest ||
      refreshRequest.mode !== 'limits' ||
      refreshRequest.id === handledRefreshIdRef.current
    ) {
      return
    }
    handledRefreshIdRef.current = refreshRequest.id
    onConsumeRefreshRequest?.(refreshRequest.id)

    if (sourcesOverride) {
      return
    }

    if (selectedHasLocal) {
      setLocalRefresh({ refreshing: true, error: null })
      void useAppStore
        .getState()
        .refreshRateLimits()
        .then(
          () => {
            if (mountedRef.current) {
              setLocalRefresh({ refreshing: false, error: null })
            }
          },
          (error: unknown) => {
            if (mountedRef.current) {
              setLocalRefresh({ refreshing: false, error: errorDetailOf(error) })
            }
          }
        )
    }

    const doRemoteRefresh = refreshRemoteLimits ?? defaultRefreshRemoteLimits
    for (const env of reachableRemoteEnvironments) {
      const startedOn = currentOwnerAccountsStream(env.id)
      setRemoteRefreshes((prev) => ({
        ...prev,
        [env.id]: {
          refreshing: true,
          error: null,
          fallbackRateLimits: prev[env.id]?.fallbackRateLimits ?? null
        }
      }))

      void doRemoteRefresh(env.id).then(
        (snapshot) => {
          applyOwnerAccountsSnapshot(env.id, snapshot, startedOn)
          if (!mountedRef.current) {
            return
          }
          setRemoteRefreshes((prev) => ({
            ...prev,
            [env.id]: {
              refreshing: false,
              error: null,
              fallbackRateLimits: snapshot.rateLimits
            }
          }))
        },
        (error: unknown) => {
          if (!mountedRef.current) {
            return
          }
          setRemoteRefreshes((prev) => ({
            ...prev,
            [env.id]: {
              refreshing: false,
              error: errorDetailOf(error),
              fallbackRateLimits: prev[env.id]?.fallbackRateLimits ?? null
            }
          }))
        }
      )
    }
  }, [
    refreshRequest,
    onConsumeRefreshRequest,
    sourcesOverride,
    selectedHasLocal,
    reachableRemoteEnvironments,
    refreshRemoteLimits
  ])

  const isAnyRefreshing =
    (selectedHasLocal && localRefresh.refreshing) ||
    reachableRemoteEnvironments.some((env) => remoteRefreshes[env.id]?.refreshing === true)

  useEffect(() => {
    onLoadingChange?.(isAnyRefreshing)
  }, [isAnyRefreshing, onLoadingChange])

  useEffect(() => {
    return () => {
      onLoadingChange?.(false)
    }
  }, [onLoadingChange])

  const sources = useMemo<readonly LimitsEnvironmentSource[]>(() => {
    if (sourcesOverride) {
      return sourcesOverride
    }
    return environments.map((env): LimitsEnvironmentSource => {
      if (env.kind === 'local') {
        return {
          id: env.id,
          label: env.label,
          kind: 'local',
          online: true,
          connectionState: 'connected',
          rateLimits: localRateLimits,
          loading: localRefresh.refreshing,
          error: localRefresh.error
            ? t('usageDashboard.limitsLoadError', 'Could not refresh limits: {{detail}}', {
                detail: localRefresh.error
              })
            : null
        }
      }
      const ownerState =
        env.id in ownerStates ? (ownerStates[env.id] ?? null) : readOwnerAccounts(env.id)
      return buildRemoteLimitsSource({ env, ownerState, manual: remoteRefreshes[env.id], t })
    })
  }, [
    sourcesOverride,
    ownerStates,
    environments,
    localRateLimits,
    localRefresh,
    remoteRefreshes,
    t
  ])

  const resetTimestamps = useMemo(() => collectLimitsResetTimestamps(sources), [sources])
  const now = useResetCountdownClock(resetTimestamps)

  const environmentGroups = useMemo(
    () =>
      buildLimitsEnvironmentGroups({
        sources,
        envFilter: effectiveEnvFilter,
        providerFilter,
        now,
        intlLocale,
        t
      }),
    [sources, effectiveEnvFilter, providerFilter, now, intlLocale, t]
  )

  if (environmentGroups.length === 0) {
    return (
      <div className="orca-ud-empty-state">
        {t('usageDashboard.limitsEmpty', 'No rate limits available for the current filter')}
      </div>
    )
  }

  return (
    <>
      {environmentGroups.map((group) => (
        <section key={group.id} data-limits-env={group.id} className="orca-ud-limits-group">
          <div className="orca-ud-limits-group-head">
            <span>{group.label}</span>
            <span>
              {group.loading
                ? t('usageDashboard.limitsLoading', 'Refreshing limits…')
                : group.connecting
                  ? t('usageDashboard.envBadgeConnecting', 'Connecting')
                  : group.offline
                    ? group.cards.length > 0
                      ? t('usageDashboard.limitsStaleSnapshot', 'Last known snapshot')
                      : t('usageDashboard.envBadgeOffline', 'Offline')
                    : group.error
                      ? t('usageDashboard.limitsStaleSnapshot', 'Last known snapshot')
                      : t('usageDashboard.limitsLiveSnapshot', 'Live rate limit snapshot')}
            </span>
          </div>

          {group.error ? (
            <div className="orca-ud-notice orca-ud-notice-error" role="status">
              <span>{group.error}</span>
            </div>
          ) : null}

          {group.statusNote ? (
            <div className="orca-ud-notice" role="status">
              <span>{group.statusNote}</span>
            </div>
          ) : null}

          {group.cards.length > 0 ? (
            <div className="orca-ud-limits-grid">
              {group.cards.map((card) => (
                <div
                  key={`${group.id}::${card.provider}`}
                  data-limits-provider={card.provider}
                  className="orca-ud-limit-card"
                >
                  <div className="orca-ud-limit-card-head">
                    <div className="orca-ud-limit-provider">
                      <ProviderIcon provider={card.provider} size={14} />
                      <span>{card.displayName}</span>
                    </div>
                    {card.accountCaption ? (
                      <span className="orca-ud-limit-account">{card.accountCaption}</span>
                    ) : null}
                  </div>

                  {card.windows.map((windowItem) => (
                    <div key={windowItem.key} className="orca-ud-limit-meter">
                      <div className="orca-ud-limit-meter-top">
                        <span className="text-foreground">{windowItem.label}</span>
                        <span className="text-muted-foreground">
                          {t('usageDashboard.limitsRemaining', '{{percent}}% left', {
                            percent: windowItem.remainingPercent
                          })}
                          {windowItem.resetCaption ? ` · ${windowItem.resetCaption}` : ''}
                        </span>
                      </div>
                      <div className="orca-ud-limit-bar-track">
                        <div
                          className="orca-ud-limit-bar-fill"
                          style={{
                            width: `${windowItem.remainingPercent}%`,
                            backgroundColor: card.colorVar
                          }}
                        />
                      </div>
                    </div>
                  ))}

                  {card.prepaidText ? (
                    <div className="orca-ud-limit-meter-top">
                      <span className="text-muted-foreground">
                        {t('usageDashboard.limitsBalance', 'Balance')}
                      </span>
                      <span className="font-medium text-foreground">{card.prepaidText}</span>
                    </div>
                  ) : null}

                  {card.errorText ? (
                    <div className="text-xs text-muted-foreground">{card.errorText}</div>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
        </section>
      ))}
    </>
  )
})
