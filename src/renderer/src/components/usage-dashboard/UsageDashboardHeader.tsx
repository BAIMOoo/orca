import React from 'react'
import { ChevronDown, RefreshCw, X } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { SettingsSegmentedControl } from '@/components/settings/form-controls/SettingsSegmentedControl'
import { ProviderIcon } from '@/components/status-bar/usage/provider-usage-panel'
import {
  USAGE_DASHBOARD_PROVIDER_ORDER,
  type UsageDashboardMode,
  type UsageDashboardProviderId,
  type UsageDashboardRange,
  type UsageDashboardScope
} from './usage-dashboard-contract'
import {
  isEnvironmentConnecting,
  isUsageDashboardHostReachable,
  resolveEffectiveEnvFilter,
  type UsageDashboardEnvironmentDescriptor
} from './usage-dashboard-environments'
import { getUsageDashboardProviderMeta } from './usage-dashboard-format'
import type { UsageDashboardEnvFilter, UsageDashboardProviderFilter } from './usage-dashboard-store'

function isUsageDashboardProviderFilter(value: string): value is UsageDashboardProviderFilter {
  return (
    value === 'all' ||
    USAGE_DASHBOARD_PROVIDER_ORDER.some((provider: UsageDashboardProviderId) => provider === value)
  )
}

export type UsageDashboardHeaderProps = {
  readonly environments: readonly UsageDashboardEnvironmentDescriptor[]
  readonly envFilter: UsageDashboardEnvFilter
  readonly providerFilter: UsageDashboardProviderFilter
  readonly scope: UsageDashboardScope
  readonly range: UsageDashboardRange
  readonly mode: UsageDashboardMode
  readonly isLoading: boolean
  readonly onEnvFilterChange: (next: UsageDashboardEnvFilter) => void
  readonly onProviderFilterChange: (next: UsageDashboardProviderFilter) => void
  readonly onScopeChange: (next: UsageDashboardScope) => void
  readonly onRangeChange: (next: UsageDashboardRange) => void
  readonly onModeChange: (next: UsageDashboardMode) => void
  readonly onRefresh: () => void
  readonly onClose: () => void
}

export const UsageDashboardHeader = React.memo(function UsageDashboardHeader({
  environments,
  envFilter,
  providerFilter,
  scope,
  range,
  mode,
  isLoading,
  onEnvFilterChange,
  onProviderFilterChange,
  onScopeChange,
  onRangeChange,
  onModeChange,
  onRefresh,
  onClose
}: UsageDashboardHeaderProps): React.JSX.Element {
  const t = useTranslate()

  const effectiveEnvFilter = resolveEffectiveEnvFilter(envFilter, environments)

  const activeEnvLabel =
    effectiveEnvFilter === 'all'
      ? t('usageDashboard.allEnvironments', 'All environments')
      : (environments.find((env) => env.id === effectiveEnvFilter)?.label ??
        t('usageDashboard.allEnvironments', 'All environments'))

  const activeProviderLabel =
    providerFilter === 'all'
      ? t('usageDashboard.allProviders', 'All providers')
      : getUsageDashboardProviderMeta(providerFilter).displayName

  const scopeOptions: readonly { value: UsageDashboardScope; label: string }[] = [
    { value: 'orca', label: t('usageDashboard.scopeOrcaOnly', 'Orca only') },
    { value: 'all', label: t('usageDashboard.scopeAllSessions', 'All sessions') }
  ]

  const rangeOptions: readonly { value: UsageDashboardRange; label: string }[] = [
    { value: '24h', label: t('usageDashboard.range24h', '24h') },
    { value: '7d', label: t('usageDashboard.range7d', '7d') },
    { value: '30d', label: t('usageDashboard.range30d', '30d') },
    { value: '90d', label: t('usageDashboard.range90d', '90d') }
  ]

  const modeOptions: readonly { value: UsageDashboardMode; label: string }[] = [
    { value: 'cost', label: t('usageDashboard.modeCost', 'Cost') },
    { value: 'tokens', label: t('usageDashboard.modeTokens', 'Tokens') },
    { value: 'limits', label: t('usageDashboard.modeLimits', 'Limits') }
  ]

  const envBadgeLabel = (env: UsageDashboardEnvironmentDescriptor): string => {
    if (env.kind === 'local') {
      return t('usageDashboard.envBadgeLocal', 'This computer')
    }
    if (isUsageDashboardHostReachable(env)) {
      return t('usageDashboard.envBadgeOnline', 'Online')
    }
    if (isEnvironmentConnecting(env)) {
      return t('usageDashboard.envBadgeConnecting', 'Connecting')
    }
    return t('usageDashboard.envBadgeOffline', 'Offline')
  }

  return (
    <header className="orca-ud-topbar" data-testid="usage-dashboard-topbar">
      <div className="orca-ud-topbar-main" data-testid="usage-dashboard-topbar-main">
        <div className="orca-ud-breadcrumbs">
          <span className="orca-ud-title">{t('usageDashboard.title', 'Usage')}</span>
          <span aria-hidden="true" className="orca-ud-sep">
            /
          </span>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="orca-ud-dd-trigger"
                aria-label={t('usageDashboard.filterEnvironmentAria', 'Filter by environment')}
              >
                <span className="orca-ud-dd-label">{activeEnvLabel}</span>
                <ChevronDown className="orca-ud-dd-chev size-3.5 shrink-0 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuRadioGroup
                value={effectiveEnvFilter}
                onValueChange={(value) => onEnvFilterChange(value)}
              >
                <DropdownMenuRadioItem value="all" indicator="check">
                  <span className="flex w-full items-center justify-between gap-4">
                    <span>{t('usageDashboard.allEnvironments', 'All environments')}</span>
                    {environments.length > 1 ? (
                      <span className="text-2xs text-muted-foreground">
                        {t('usageDashboard.environmentCount', '{{count}} hosts', {
                          count: environments.length
                        })}
                      </span>
                    ) : null}
                  </span>
                </DropdownMenuRadioItem>
                {environments.map((env) => (
                  <DropdownMenuRadioItem key={env.id} value={env.id} indicator="check">
                    <span className="flex w-full items-center justify-between gap-4">
                      <span>{env.label}</span>
                      <span className="text-2xs text-muted-foreground">{envBadgeLabel(env)}</span>
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>

          <span aria-hidden="true" className="orca-ud-sep">
            /
          </span>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="orca-ud-dd-trigger"
                aria-label={t('usageDashboard.filterProviderAria', 'Filter by provider')}
              >
                <span className="orca-ud-dd-label">{activeProviderLabel}</span>
                <ChevronDown className="orca-ud-dd-chev size-3.5 shrink-0 text-muted-foreground" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuRadioGroup
                value={providerFilter}
                onValueChange={(value) => {
                  if (isUsageDashboardProviderFilter(value)) {
                    onProviderFilterChange(value)
                  }
                }}
              >
                <DropdownMenuRadioItem value="all" indicator="check">
                  {t('usageDashboard.allProviders', 'All providers')}
                </DropdownMenuRadioItem>
                {USAGE_DASHBOARD_PROVIDER_ORDER.map((providerId) => {
                  const meta = getUsageDashboardProviderMeta(providerId)
                  return (
                    <DropdownMenuRadioItem key={providerId} value={providerId} indicator="check">
                      <span className="inline-flex items-center gap-2">
                        <ProviderIcon
                          provider={providerId === 'opencode' ? 'opencode-go' : providerId}
                          size={13}
                        />
                        <span>{meta.displayName}</span>
                      </span>
                    </DropdownMenuRadioItem>
                  )
                })}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>

          {mode !== 'limits' ? (
            <div className="orca-ud-scope-wrap">
              <SettingsSegmentedControl
                value={scope}
                onChange={onScopeChange}
                options={scopeOptions}
                size="sm"
                ariaLabel={t('usageDashboard.scopeAria', 'Session scope')}
              />
            </div>
          ) : null}
        </div>

        <div className="orca-ud-topbar-controls" data-testid="usage-dashboard-topbar-controls">
          <SettingsSegmentedControl
            value={range}
            onChange={onRangeChange}
            options={rangeOptions}
            size="sm"
            ariaLabel={t('usageDashboard.rangeAria', 'Time range')}
          />

          <SettingsSegmentedControl
            value={mode}
            onChange={onModeChange}
            options={modeOptions}
            size="sm"
            ariaLabel={t('usageDashboard.modeAria', 'Display metric')}
          />
        </div>
      </div>

      <div className="orca-ud-topbar-util" data-testid="usage-dashboard-topbar-util">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost-muted"
              size="icon-toolbar"
              disabled={isLoading}
              aria-label={t('usageDashboard.refreshTooltip', 'Refresh usage data')}
              onClick={onRefresh}
            >
              <RefreshCw
                className={
                  isLoading ? 'size-3.5 animate-spin motion-reduce:animate-none' : 'size-3.5'
                }
              />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {t('usageDashboard.refreshTooltip', 'Refresh usage data')}
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost-muted"
              size="icon-toolbar"
              aria-label={t('usageDashboard.closeTooltip', 'Close usage dashboard')}
              onClick={onClose}
            >
              <X className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {t('usageDashboard.closeTooltip', 'Close usage dashboard')}
          </TooltipContent>
        </Tooltip>
      </div>
    </header>
  )
})
