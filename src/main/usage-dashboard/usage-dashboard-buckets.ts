import type {
  UsageDashboardRange,
  UsageDashboardSeriesBucket
} from '../../shared/usage-dashboard/types'
import { formatLocalDay } from '../usage/reporting/range-query/usage-calendar-range'

const HOUR_MS = 3_600_000
const DAYS = { '7d': 7, '30d': 30, '90d': 90 }

function bucket(startMs: number, hourly: boolean): UsageDashboardSeriesBucket {
  const start = new Date(startMs)
  const day = formatLocalDay(start)
  return {
    bucketKey: hourly ? `${day}T${String(start.getHours()).padStart(2, '0')}` : day,
    bucketStartMs: startMs,
    byProvider: {},
    totalTokens: 0,
    totalCostUsd: 0
  }
}

export function usageDashboardBuckets(range: UsageDashboardRange, nowMs: number) {
  const now = new Date(nowMs)
  if (range === '24h') {
    // Epoch subtraction retains both occurrences of a repeated clock hour at fall-back.
    const start =
      nowMs - now.getMinutes() * 60_000 - now.getSeconds() * 1000 - now.getMilliseconds()
    return Array.from({ length: 24 }, (_, index) => bucket(start - (23 - index) * HOUR_MS, true))
  }
  const count = DAYS[range]
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(nowMs)
    date.setDate(now.getDate() - (count - 1 - index))
    date.setHours(0, 0, 0, 0)
    return bucket(date.getTime(), false)
  })
}

export function findUsageBucket(series: UsageDashboardSeriesBucket[], timestampMs: number) {
  let start = 0
  let end = series.length
  while (end - start > 1) {
    const mid = Math.floor((start + end) / 2)
    if (series[mid].bucketStartMs > timestampMs) {
      end = mid
    } else {
      start = mid
    }
  }
  return series[start]
}
