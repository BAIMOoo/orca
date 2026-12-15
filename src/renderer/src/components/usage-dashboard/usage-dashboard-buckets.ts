import type { UsageDashboardRange, UsageDashboardSeriesBucket } from './usage-dashboard-contract'

export const HOUR_MS = 3_600_000

const MODEL_TIER_SUFFIX_RE =
  /(?:-(?:tiered-(?:xhigh|high|medium|low|minimal)|xhigh|high|medium|low|minimal|thinking))+$/i
const CALENDAR_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/

export function normalizeLegacyModelFamily(rawModel: string): string {
  const trimmed = rawModel.trim()
  if (!trimmed) {
    return 'unknown'
  }
  const normalized = trimmed.replace(MODEL_TIER_SUFFIX_RE, '')
  return normalized.length > 0 ? normalized : trimmed
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function formatLocalDayKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

export function formatLocalHourKey(date: Date): string {
  return `${formatLocalDayKey(date)}T${pad2(date.getHours())}`
}

/** Aligns any epoch timestamp down to its exact UTC hour boundary (immune to DST ambiguity). */
export function alignToUtcHourMs(ms: number): number {
  return Math.floor(ms / HOUR_MS) * HOUR_MS
}

export function parseCalendarDayStartMs(dayKey: string): number | null {
  const match = CALENDAR_DAY_RE.exec(dayKey)
  if (!match) {
    return null
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const dt = new Date(year, month - 1, day, 0, 0, 0, 0)
  if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day) {
    return null
  }
  return dt.getTime()
}

export function rangeDayCount(range: Exclude<UsageDashboardRange, '24h'>): number {
  return range === '7d' ? 7 : range === '30d' ? 30 : 90
}

export function buildEmptySeriesBuckets(
  range: UsageDashboardRange,
  nowMs: number
): UsageDashboardSeriesBucket[] {
  if (range === '24h') {
    const endHourUtcMs = alignToUtcHourMs(nowMs)
    const buckets: UsageDashboardSeriesBucket[] = []
    for (let offset = 23; offset >= 0; offset -= 1) {
      const startMs = endHourUtcMs - offset * HOUR_MS
      buckets.push({
        bucketKey: formatLocalHourKey(new Date(startMs)),
        bucketStartMs: startMs,
        byProvider: {},
        totalTokens: 0,
        totalCostUsd: 0
      })
    }
    return buckets
  }

  const now = new Date(nowMs)
  const dayCount = rangeDayCount(range)
  const endDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0)
  const buckets: UsageDashboardSeriesBucket[] = []
  for (let offset = dayCount - 1; offset >= 0; offset -= 1) {
    const dt = new Date(endDay.getFullYear(), endDay.getMonth(), endDay.getDate() - offset)
    buckets.push({
      bucketKey: formatLocalDayKey(dt),
      bucketStartMs: dt.getTime(),
      byProvider: {},
      totalTokens: 0,
      totalCostUsd: 0
    })
  }
  return buckets
}
