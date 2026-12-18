import { useCanvasPresence } from './use-canvas-presence'
import React from 'react'
import { Monitor, Server, X } from 'lucide-react'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import {
  computeMemoryRatioPercent,
  formatBytesCompact,
  formatMemoryPair,
  formatPercentMetric
} from './global-canvas-formatters'
import type { CanvasHostHubModel, CanvasHostResourceSummary } from './global-canvas-ui-types'

function formatResourcePair(
  memoryBytes: number | undefined,
  cpuPercent: number | undefined
): string | null {
  const mem = formatBytesCompact(memoryBytes)
  const cpu = formatPercentMetric(cpuPercent)
  if (mem && cpu) {
    return `${mem} · ${cpu}`
  }
  return mem ?? cpu
}

function resourceStatusNotice(
  host: CanvasHostHubModel,
  resources: CanvasHostResourceSummary | null,
  t: Translate
): string | null {
  if (!host.isOnline) {
    return t('globalCanvas.hostOfflinePausedNotice', 'Offline · sampling paused')
  }
  if (resources?.status === 'paused') {
    return t('globalCanvas.hostSamplingPaused', 'Sampling paused')
  }
  if (!resources || resources.status === 'loading') {
    return t('globalCanvas.hostLoadingNotice', 'Loading resource snapshot…')
  }
  if (resources.status === 'update-required') {
    return t(
      'globalCanvas.hostUpdateRequiredNotice',
      'Remote host needs an update to report full resource details.'
    )
  }
  if (resources.status === 'unreachable') {
    return t('globalCanvas.hostUnreachableNotice', 'Unable to connect to this computer right now.')
  }
  return null
}

export const GlobalCanvasHostDetailPopover = React.memo(function GlobalCanvasHostDetailPopover({
  host,
  onClose
}: {
  host: CanvasHostHubModel | null
  onClose: () => void
}): React.JSX.Element | null {
  const presence = useCanvasPresence(host)
  if (!presence.value) {
    return null
  }
  return <HostDetailContent host={presence.value} onClose={onClose} presence={presence} />
})

function HostDetailContent({
  host,
  onClose,
  presence
}: {
  host: CanvasHostHubModel
  onClose: () => void
  presence: ReturnType<typeof useCanvasPresence<CanvasHostHubModel>>
}) {
  const t = useTranslate()
  const resources = host.resources
  const statusNotice = resourceStatusNotice(host, resources, t)

  const hostRamPair = formatMemoryPair(
    resources?.hostMemoryUsedBytes,
    resources?.hostMemoryTotalBytes
  )
  const hostRamPct = computeMemoryRatioPercent(
    resources?.hostMemoryUsedBytes,
    resources?.hostMemoryTotalBytes,
    resources?.hostMemoryPercent
  )
  const trackedCpu = formatPercentMetric(resources?.trackedProcessCpuPercent)
  const trackedMem = formatBytesCompact(resources?.trackedProcessMemoryBytes)
  const appSummary = formatResourcePair(
    resources?.breakdown?.app?.memory ?? resources?.appMemoryBytes,
    resources?.breakdown?.app?.cpu ?? resources?.appCpuPercent
  )
  const agentsBreakdown = resources?.breakdown?.agents
  const terminalsBreakdown = resources?.breakdown?.terminals
  const browsersBreakdown = resources?.breakdown?.browsers
  const worktrees = resources?.breakdown?.worktrees ?? []
  const unattributedTerminals = resources?.breakdown?.unattributedTerminalCount

  return (
    <section
      className="orca-gc-popover orca-fm-popover"
      data-fm-state={presence.state}
      inert={presence.state === 'exiting'}
      aria-hidden={presence.state === 'exiting'}
      onAnimationEnd={presence.onAnimationEnd}
      role="dialog"
      aria-label={t('globalCanvas.hostDetailDialogAria', '{{name}} resource details', {
        name: host.label
      })}
      data-host-detail-popover={presence.state !== 'exiting' ? host.hostId : undefined}
    >
      <div className="orca-gc-popover-hdr">
        <div className="orca-gc-hub-name">
          {host.isLocal ? (
            <Monitor className="size-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <Server className="size-3.5 shrink-0" aria-hidden="true" />
          )}
          <span className="min-w-0 truncate">{host.label}</span>
          <span className="orca-gc-host-chip">
            {host.isLocal
              ? t('globalCanvas.hostLocalTag', 'Local')
              : t('globalCanvas.hostRemoteTag', 'Remote')}
          </span>
        </div>
        <button
          type="button"
          className="orca-gc-icon-btn"
          aria-label={t('globalCanvas.closeDetails', 'Close details')}
          onClick={onClose}
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      </div>

      <div className="orca-gc-popover-body scrollbar-sleek">
        {statusNotice ? (
          <div className="orca-gc-hub-notice" data-host-detail-status={resources?.status ?? 'none'}>
            {statusNotice}
          </div>
        ) : (
          <>
            <div className="orca-gc-detail-section">
              <div className="orca-gc-detail-heading">
                {t('globalCanvas.detailHostOverview', 'Host overview')}
              </div>
              {hostRamPair ? (
                <div className="orca-gc-detail-row">
                  <span>{t('globalCanvas.detailHostMemory', 'Host memory')}</span>
                  <strong className="orca-gc-metric-val">
                    {hostRamPct === null ? hostRamPair : `${hostRamPair} (${hostRamPct}%)`}
                  </strong>
                </div>
              ) : null}
              {typeof resources?.cpuCoreCount === 'number' ? (
                <div className="orca-gc-detail-row">
                  <span>{t('globalCanvas.detailCpuCores', 'CPU cores')}</span>
                  <strong className="orca-gc-metric-val">
                    {t('globalCanvas.cpuCoreCountValue', '{{count}} cores', {
                      count: resources.cpuCoreCount
                    })}
                  </strong>
                </div>
              ) : null}
              {typeof resources?.loadAverage1m === 'number' ? (
                <div className="orca-gc-detail-row">
                  <span>{t('globalCanvas.detailLoad1m', 'Load (1m)')}</span>
                  <strong className="orca-gc-metric-val">
                    {resources.loadAverage1m.toFixed(2)}
                  </strong>
                </div>
              ) : null}
              {trackedCpu ? (
                <div className="orca-gc-detail-row">
                  <span>{t('globalCanvas.detailTrackedCpu', 'Tracked process CPU')}</span>
                  <strong className="orca-gc-metric-val">{trackedCpu}</strong>
                </div>
              ) : null}
              {trackedMem ? (
                <div className="orca-gc-detail-row">
                  <span>{t('globalCanvas.detailTrackedMemory', 'Tracked process memory')}</span>
                  <strong className="orca-gc-metric-val">{trackedMem}</strong>
                </div>
              ) : null}
            </div>

            <div className="orca-gc-detail-section">
              <div className="orca-gc-detail-heading">
                {t('globalCanvas.detailBreakdown', 'Process breakdown')}
              </div>
              {appSummary ? (
                <div className="orca-gc-detail-row">
                  <span>{t('globalCanvas.detailOrcaApp', 'Orca app')}</span>
                  <strong className="orca-gc-metric-val">{appSummary}</strong>
                </div>
              ) : null}

              {resources?.breakdownSupported && agentsBreakdown ? (
                <div className="orca-gc-detail-row">
                  <span>
                    {t('globalCanvas.detailAgentsWithCount', 'Agents ({{count}})', {
                      count: agentsBreakdown.count
                    })}
                  </span>
                  <strong className="orca-gc-metric-val">
                    {formatResourcePair(agentsBreakdown.memory, agentsBreakdown.cpu)}
                  </strong>
                </div>
              ) : !host.isLocal || !resources?.breakdownSupported ? (
                <div className="orca-gc-detail-row" data-remote-agents-unreported="">
                  <span>{t('globalCanvas.detailAgents', 'Agents')}</span>
                  <span className="orca-gc-detail-muted">
                    {t('globalCanvas.remoteNotReported', 'Not reported by remote')}
                  </span>
                </div>
              ) : null}

              {resources?.breakdownSupported && terminalsBreakdown ? (
                <div className="orca-gc-detail-row">
                  <span>
                    {t('globalCanvas.detailTerminalsWithCount', 'Terminals ({{count}})', {
                      count: terminalsBreakdown.count
                    })}
                  </span>
                  <strong className="orca-gc-metric-val">
                    {formatResourcePair(terminalsBreakdown.memory, terminalsBreakdown.cpu)}
                  </strong>
                </div>
              ) : null}

              {resources?.breakdownSupported && browsersBreakdown ? (
                <div className="orca-gc-detail-row">
                  <span>
                    {t('globalCanvas.detailBrowsersWithCount', 'Browsers ({{count}})', {
                      count: browsersBreakdown.count
                    })}
                  </span>
                  <strong className="orca-gc-metric-val">
                    {formatResourcePair(browsersBreakdown.memory, browsersBreakdown.cpu)}
                  </strong>
                </div>
              ) : null}

              {typeof unattributedTerminals === 'number' && unattributedTerminals > 0 ? (
                <div className="orca-gc-detail-row">
                  <span>{t('globalCanvas.detailUnattributedTerminals', 'Other terminals')}</span>
                  <strong className="orca-gc-metric-val">{unattributedTerminals}</strong>
                </div>
              ) : null}
            </div>

            {worktrees.length > 0 ? (
              <div className="orca-gc-detail-section">
                <div className="orca-gc-detail-heading">
                  {t('globalCanvas.detailWorktrees', 'Worktrees')}
                </div>
                {worktrees.map((worktree) => (
                  <div key={worktree.id} className="orca-gc-detail-row">
                    <span className="min-w-0 truncate">{worktree.label}</span>
                    <strong className="orca-gc-metric-val">
                      {formatResourcePair(worktree.memory, worktree.cpu)}
                    </strong>
                  </div>
                ))}
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  )
}
