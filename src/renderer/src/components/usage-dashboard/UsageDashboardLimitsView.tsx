import React, { useEffect, useMemo, useState } from 'react'
import { useAppStore } from '@/store/index'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { readOwnerAccounts } from '@/runtime/provider-accounts/observations/owner-accounts-stream'
import type { ProviderAccountsSnapshot } from '@/runtime/provider-accounts/observations/runtime-provider-accounts-client'
import { ProviderIcon } from '@/components/status-bar/usage/provider-usage-panel'
import { useResetCountdownClock } from '@/components/status-bar/usage/useResetCountdownClock'
import type { RateLimitState } from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { UsageDashboardEnvironmentDescriptor } from './usage-dashboard-client'
import {
  buildLimitsEnvironmentGroups,
  collectLimitsResetTimestamps,
  type LimitsEnvironmentSource
} from './usage-dashboard-limits-model'
import type { UsageDashboardEnvFilter, UsageDashboardProviderFilter } from './usage-dashboard-store'

type RemoteLimitsFetchState = {
  readonly rateLimits: RateLimitState | null
  readonly loading: boolean
  readonly error: string | null
}

const REMOTE_LIMITS_TIMEOUT_MS = 20_000

export type UsageDashboardLimitsViewProps = {
  readonly environments: readonly UsageDashboardEnvironmentDescriptor[]
  readonly envFilter: UsageDashboardEnvFilter
  readonly providerFilter: UsageDashboardProviderFilter
  readonly refreshNonce: number
  /** Optional test/caller override for deterministic limits rendering without live store/RPC. */
  readonly sourcesOverride?: readonly LimitsEnvironmentSource[]
}

export const UsageDashboardLimitsView = React.memo(function UsageDashboardLimitsView({
  environments,
  envFilter,
  providerFilter,
  refreshNonce,
  sourcesOverride
}: UsageDashboardLimitsViewProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const localRateLimits = useAppStore((s) => s.rateLimits)
  const [remoteStates, setRemoteStates] = useState<
    Readonly<Record<string, RemoteLimitsFetchState>>
  >({})

  const remoteEnvironments = useMemo(
    () =>
      environments.filter(
        (env) => env.kind === 'remote' && (envFilter === 'all' ? env.online : env.id === envFilter)
      ),
    [environments, envFilter]
  )

  useEffect(() => {
    if (sourcesOverride || remoteEnvironments.length === 0) {
      return
    }
    let cancelled = false
    const forceRefresh = refreshNonce > 0

    const initial: Record<string, RemoteLimitsFetchState> = {}
    for (const env of remoteEnvironments) {
      const cached = readOwnerAccounts(env.id)?.snapshot?.rateLimits ?? null
      initial[env.id] = {
        rateLimits: cached,
        loading: cached === null || forceRefresh,
        error: null
      }
    }
    setRemoteStates(initial)

    void Promise.allSettled(
      remoteEnvironments.map(async (env) => {
        const snapshot = await callRuntimeRpc<ProviderAccountsSnapshot>(
          { kind: 'environment', environmentId: env.id },
          'accounts.list',
          forceRefresh ? { refreshUsage: true } : {},
          { timeoutMs: REMOTE_LIMITS_TIMEOUT_MS }
        )
        return { envId: env.id, rateLimits: snapshot.rateLimits }
      })
    ).then((results) => {
      if (cancelled) {
        return
      }
      setRemoteStates((prev) => {
        const next: Record<string, RemoteLimitsFetchState> = { ...prev }
        results.forEach((res, idx) => {
          const env = remoteEnvironments[idx]
          if (!env) {
            return
          }
          if (res.status === 'fulfilled') {
            next[env.id] = {
              rateLimits: res.value.rateLimits,
              loading: false,
              error: null
            }
          } else {
            const detail =
              res.reason instanceof Error && res.reason.message
                ? res.reason.message
                : String(res.reason)
            next[env.id] = {
              rateLimits: prev[env.id]?.rateLimits ?? null,
              loading: false,
              error: detail
            }
          }
        })
        return next
      })
    })

    return () => {
      cancelled = true
    }
  }, [remoteEnvironments, refreshNonce, sourcesOverride])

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
          rateLimits: localRateLimits
        }
      }
      const remote = remoteStates[env.id]
      const cached = readOwnerAccounts(env.id)?.snapshot?.rateLimits ?? null
      return {
        id: env.id,
        label: env.label,
        kind: 'remote',
        online: env.online,
        rateLimits: remote?.rateLimits ?? cached,
        loading: remote?.loading ?? false,
        error: remote?.error ?? null
      }
    })
  }, [sourcesOverride, environments, localRateLimits, remoteStates])

  const resetTimestamps = useMemo(() => collectLimitsResetTimestamps(sources), [sources])
  const now = useResetCountdownClock(resetTimestamps)

  const environmentGroups = useMemo(
    () =>
      buildLimitsEnvironmentGroups({
        sources,
        envFilter,
        providerFilter,
        now,
        intlLocale,
        t
      }),
    [sources, envFilter, providerFilter, now, intlLocale, t]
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
                : t('usageDashboard.limitsLiveSnapshot', 'Live rate limit snapshot')}
            </span>
          </div>

          {group.error ? (
            <div className="orca-ud-notice orca-ud-notice-error">
              <span>
                {t('usageDashboard.limitsLoadError', 'Could not refresh limits: {{detail}}', {
                  detail: group.error
                })}
              </span>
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
