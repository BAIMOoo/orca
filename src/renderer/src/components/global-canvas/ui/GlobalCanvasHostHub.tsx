import React from 'react'
import { ArrowUpRight, Monitor, Server } from 'lucide-react'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  computeHostAccentTone,
  computeMemoryRatioPercent,
  formatBytesCompact,
  formatMemoryPair,
  formatPercentMetric
} from './global-canvas-formatters'
import type {
  CanvasHostHubModel,
  CanvasHostResourceSummary,
  CanvasPoint
} from './global-canvas-ui-types'

export type GlobalCanvasHostHubProps = {
  host: CanvasHostHubModel
  position: CanvasPoint
  dragOffset: CanvasPoint | null
  isDragging: boolean
  isArranging?: boolean
  onPointerDownDrag: (hostId: string, event: React.PointerEvent<HTMLDivElement>) => void
  onOpenDetails: (hostId: string) => void
}

function resolveCpuMetric(
  resources: CanvasHostResourceSummary,
  t: Translate
): { label: string; value: string; barPercent: number | null } {
  const procCpu = formatPercentMetric(resources.trackedProcessCpuPercent)
  if (procCpu !== null && typeof resources.trackedProcessCpuPercent === 'number') {
    const coreDivisor =
      typeof resources.cpuCoreCount === 'number' && resources.cpuCoreCount > 0
        ? resources.cpuCoreCount
        : 1
    const normalized = Math.min(100, Math.round(resources.trackedProcessCpuPercent / coreDivisor))
    return {
      label: t('globalCanvas.metricProcessCpu', 'Process CPU'),
      value: procCpu,
      barPercent: normalized
    }
  }
  if (typeof resources.loadAverage1m === 'number' && Number.isFinite(resources.loadAverage1m)) {
    const loadPct =
      typeof resources.cpuCoreCount === 'number' && resources.cpuCoreCount > 0
        ? Math.min(100, Math.round((resources.loadAverage1m / resources.cpuCoreCount) * 100))
        : null
    return {
      label: t('globalCanvas.metricLoad', 'Load'),
      value: resources.loadAverage1m.toFixed(2),
      barPercent: loadPct
    }
  }
  if (typeof resources.cpuCoreCount === 'number' && Number.isFinite(resources.cpuCoreCount)) {
    return {
      label: t('globalCanvas.metricCpu', 'CPU'),
      value: t('globalCanvas.cpuCoreCountShort', '{{count}}C', { count: resources.cpuCoreCount }),
      barPercent: null
    }
  }
  return {
    label: t('globalCanvas.metricCpu', 'CPU'),
    value: '—',
    barPercent: null
  }
}

function resolveMemoryMetric(
  resources: CanvasHostResourceSummary,
  t: Translate
): { label: string; value: string; barPercent: number | null } {
  const hostPair = formatMemoryPair(resources.hostMemoryUsedBytes, resources.hostMemoryTotalBytes)
  if (hostPair) {
    return {
      label: t('globalCanvas.metricHostRam', 'Host RAM'),
      value: hostPair,
      barPercent: computeMemoryRatioPercent(
        resources.hostMemoryUsedBytes,
        resources.hostMemoryTotalBytes,
        resources.hostMemoryPercent
      )
    }
  }
  const procMem = formatBytesCompact(resources.trackedProcessMemoryBytes)
  if (procMem) {
    return {
      label: t('globalCanvas.metricProcessRam', 'Process RAM'),
      value: procMem,
      barPercent: null
    }
  }
  return {
    label: t('globalCanvas.metricMemory', 'Memory'),
    value: '—',
    barPercent: null
  }
}

function hostUnavailableCopy(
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
    return t('globalCanvas.hostSamplingLoading', 'Reading resource snapshot…')
  }
  if (resources.status === 'update-required') {
    return t('globalCanvas.hostUpdateRequired', 'Remote update required')
  }
  if (resources.status === 'unreachable') {
    return t('globalCanvas.hostUnreachable', 'Unable to connect')
  }
  return null
}

function hostToneClassName(tone: number): string {
  switch (tone) {
    case 1:
      return 'is-tone-1'
    case 2:
      return 'is-tone-2'
    case 3:
      return 'is-tone-3'
    default:
      return ''
  }
}

export const GlobalCanvasHostHub = React.memo(function GlobalCanvasHostHub({
  host,
  position,
  dragOffset,
  isDragging,
  isArranging = false,
  onPointerDownDrag,
  onOpenDetails
}: GlobalCanvasHostHubProps): React.JSX.Element {
  const t = useTranslate()
  const toneClass = hostToneClassName(computeHostAccentTone(host.hostId, host.isLocal))
  const unavailable = hostUnavailableCopy(host, host.resources, t)
  const cpuMetric = !unavailable && host.resources ? resolveCpuMetric(host.resources, t) : null
  const ramMetric = !unavailable && host.resources ? resolveMemoryMetric(host.resources, t) : null
  const translateX = position.x + (dragOffset?.x ?? 0)
  const translateY = position.y + (dragOffset?.y ?? 0)

  return (
    <div
      className={cn(
        'orca-gc-hub',
        toneClass,
        !host.isOnline && 'is-offline',
        isDragging && 'is-dragging'
      )}
      data-arranging={isArranging && !isDragging ? 'true' : undefined}
      data-host-hub={host.hostId}
      data-host-online={host.isOnline ? 'true' : 'false'}
      style={{ transform: `translate3d(${translateX}px, ${translateY}px, 0)` }}
      onPointerDown={(event) => {
        if (
          event.button !== 0 ||
          (event.target instanceof Element && event.target.closest('button'))
        ) {
          return
        }
        onPointerDownDrag(host.hostId, event)
      }}
    >
      <div className="orca-gc-hub-top">
        <div className="orca-gc-hub-name">
          {host.isLocal ? (
            <Monitor className="size-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <Server className="size-3.5 shrink-0" aria-hidden="true" />
          )}
          <span className="min-w-0 truncate">{host.label}</span>
        </div>
        <span className={cn('orca-gc-hub-status', !host.isOnline && 'is-offline')}>
          {host.isOnline
            ? t('globalCanvas.hostOnlineSessions', 'Online · {{count}}', {
                count: host.sessionCount
              })
            : t('globalCanvas.hostOfflineLabel', 'Offline')}
        </span>
      </div>

      {unavailable ? (
        <div className="orca-gc-hub-notice" data-host-hub-notice="">
          {unavailable}
        </div>
      ) : (
        <div className="orca-gc-hub-metrics">
          <div className="orca-gc-metric-box">
            <div className="orca-gc-metric-row">
              <span className="min-w-0 truncate">{cpuMetric?.label}</span>
              <span className="orca-gc-metric-val">{cpuMetric?.value}</span>
            </div>
            {cpuMetric?.barPercent !== null && cpuMetric?.barPercent !== undefined ? (
              <div className="orca-gc-bar-track">
                <div className="orca-gc-bar-fill" style={{ width: `${cpuMetric.barPercent}%` }} />
              </div>
            ) : null}
          </div>
          <div className="orca-gc-metric-box">
            <div className="orca-gc-metric-row">
              <span className="min-w-0 truncate">{ramMetric?.label}</span>
              <span className="orca-gc-metric-val">{ramMetric?.value}</span>
            </div>
            {ramMetric?.barPercent !== null && ramMetric?.barPercent !== undefined ? (
              <div className="orca-gc-bar-track">
                <div className="orca-gc-bar-fill" style={{ width: `${ramMetric.barPercent}%` }} />
              </div>
            ) : null}
          </div>
        </div>
      )}

      <div className="orca-gc-hub-foot">
        <span className="min-w-0 truncate">
          {host.attentionCount > 0
            ? t('globalCanvas.hostAttentionSummary', '{{count}} needing attention', {
                count: host.attentionCount
              })
            : host.workingCount > 0
              ? t('globalCanvas.hostWorkingSummary', '{{count}} working', {
                  count: host.workingCount
                })
              : t('globalCanvas.hostResourceSource', 'Orca Resources')}
        </span>
        <button
          type="button"
          className="orca-gc-link-btn"
          data-host-detail-btn={host.hostId}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => onOpenDetails(host.hostId)}
        >
          <span>{t('globalCanvas.viewDetails', 'Details')}</span>
          <ArrowUpRight className="size-3 shrink-0" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
})
