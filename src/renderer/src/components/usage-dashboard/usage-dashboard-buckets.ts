import type { UsageDashboardRange, UsageDashboardSeriesBucket } from './usage-dashboard-contract'

const MODEL_TIER_SUFFIX_RE =
  /(?:-(?:tiered-(?:xhigh|high|medium|low|minimal)|xhigh|high|medium|low|minimal|thinking))+$/i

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

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

function localHourKey(date: Date): string {
  return `${localDayKey(date)}T${pad2(date.getHours())}`
}

export function buildEmptySeriesBuckets(
  range: UsageDashboardRange,
  nowMs: number
): UsageDashboardSeriesBucket[] {
  const now = new Date(nowMs)
  if (range === '24h') {
    const endHour = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      now.getHours(),
      0,
      0,
      0
    )
    const buckets: UsageDashboardSeriesBucket[] = []
    for (let offset = 23; offset >= 0; offset -= 1) {
      const dt = new Date(endHour.getTime() - offset * 3_600_000)
      buckets.push({
        bucketKey: localHourKey(dt),
        bucketStartMs: dt.getTime(),
        byProvider: {},
        totalTokens: 0,
        totalCostUsd: 0
      })
    }
    return buckets
  }
  const dayCount = range === '7d' ? 7 : range === '30d' ? 30 : 90
  const endDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0)
  const buckets: UsageDashboardSeriesBucket[] = []
  for (let offset = dayCount - 1; offset >= 0; offset -= 1) {
    const dt = new Date(endDay.getFullYear(), endDay.getMonth(), endDay.getDate() - offset)
    buckets.push({
      bucketKey: localDayKey(dt),
      bucketStartMs: dt.getTime(),
      byProvider: {},
      totalTokens: 0,
      totalCostUsd: 0
    })
  }
  return buckets
}
