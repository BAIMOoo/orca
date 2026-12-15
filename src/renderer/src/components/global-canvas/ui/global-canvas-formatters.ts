import { CANVAS_HIGH_CONTEXT_THRESHOLD } from './global-canvas-constants'

const BYTES_PER_KB = 1024
const BYTES_PER_MB = BYTES_PER_KB * 1024
const BYTES_PER_GB = BYTES_PER_MB * 1024

export function formatBytesCompact(bytes: number | null | undefined): string | null {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return null
  }
  if (bytes >= BYTES_PER_GB) {
    const gb = bytes / BYTES_PER_GB
    return `${gb >= 100 ? gb.toFixed(0) : gb.toFixed(1)} GB`
  }
  if (bytes >= BYTES_PER_MB) {
    const mb = bytes / BYTES_PER_MB
    return `${mb >= 100 ? mb.toFixed(0) : mb.toFixed(1)} MB`
  }
  const kb = bytes / BYTES_PER_KB
  return `${Math.max(0, Math.round(kb))} KB`
}

export function formatMemoryPair(
  usedBytes: number | null | undefined,
  totalBytes: number | null | undefined
): string | null {
  if (
    typeof usedBytes !== 'number' ||
    !Number.isFinite(usedBytes) ||
    typeof totalBytes !== 'number' ||
    !Number.isFinite(totalBytes) ||
    totalBytes <= 0
  ) {
    return null
  }
  if (totalBytes >= BYTES_PER_GB) {
    const usedGb = usedBytes / BYTES_PER_GB
    const totalGb = totalBytes / BYTES_PER_GB
    const totalStr = totalGb >= 10 ? totalGb.toFixed(0) : totalGb.toFixed(1)
    return `${usedGb.toFixed(1)} / ${totalStr} GB`
  }
  const usedLabel = formatBytesCompact(usedBytes)
  const totalLabel = formatBytesCompact(totalBytes)
  return usedLabel && totalLabel ? `${usedLabel} / ${totalLabel}` : null
}

export function formatPercentMetric(value: number | null | undefined): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return null
  }
  return `${Math.round(value)}%`
}

export function computeMemoryRatioPercent(
  usedBytes: number | null | undefined,
  totalBytes: number | null | undefined,
  explicitPercent?: number | null
): number | null {
  if (typeof explicitPercent === 'number' && Number.isFinite(explicitPercent)) {
    return Math.min(100, Math.max(0, Math.round(explicitPercent)))
  }
  if (
    typeof usedBytes === 'number' &&
    Number.isFinite(usedBytes) &&
    typeof totalBytes === 'number' &&
    Number.isFinite(totalBytes) &&
    totalBytes > 0
  ) {
    return Math.min(100, Math.max(0, Math.round((usedBytes / totalBytes) * 100)))
  }
  return null
}

export function shouldShowContextBadge(
  contextUsagePercent: number | null | undefined
): contextUsagePercent is number {
  return (
    typeof contextUsagePercent === 'number' &&
    Number.isFinite(contextUsagePercent) &&
    contextUsagePercent >= CANVAS_HIGH_CONTEXT_THRESHOLD
  )
}

export function formatCompactCardTime(timestamp: number | null | undefined, now: number): string {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) {
    return ''
  }
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000))
  if (diffSec < 60) {
    return '<1m'
  }
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) {
    return `${diffMin}m`
  }
  const diffHours = Math.floor(diffMin / 60)
  if (diffHours < 24) {
    return `${diffHours}h`
  }
  const diffDays = Math.floor(diffHours / 24)
  return `${diffDays}d`
}

export function computeHostAccentTone(hostId: string, isLocal: boolean): number {
  if (isLocal) {
    return 0
  }
  let hash = 0
  for (let index = 0; index < hostId.length; index += 1) {
    hash = (hash * 31 + hostId.charCodeAt(index)) % 997
  }
  return 1 + (hash % 3)
}
