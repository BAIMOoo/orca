import {
  USAGE_DASHBOARD_PROVIDER_ORDER,
  type UsageDashboardProviderId,
  type UsageDashboardQueryResponse,
  type UsageDashboardRange,
  type UsageDashboardSeriesBucket
} from './usage-dashboard-contract'

export const HOUR_MS = 3_600_000

const MODEL_TIER_SUFFIX_RE =
  /(?:-(?:tiered-(?:xhigh|high|medium|low|minimal)|xhigh|high|medium|low|minimal|thinking))+$/i
const CALENDAR_DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const HOUR_BUCKET_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})(?::(\d{2}))?$/

function baseHourLabel(
  bucket: Pick<UsageDashboardSeriesBucket, 'bucketKey' | 'bucketStartMs'>,
  isZh: boolean
): string {
  const match = HOUR_BUCKET_KEY_RE.exec(bucket.bucketKey)
  if (match) {
    const minuteText = match[5] ?? '00'
    return isZh && minuteText === '00' ? `${match[4]}:00时` : `${match[4]}:${minuteText}`
  }
  const date = new Date(bucket.bucketStartMs)
  const h = pad2(date.getHours())
  const m = pad2(date.getMinutes())
  return isZh && m === '00' ? `${h}:00时` : `${h}:${m}`
}

function inferBucketUtcOffsetMinutes(
  bucket: Pick<UsageDashboardSeriesBucket, 'bucketKey' | 'bucketStartMs'>
): number | null {
  if (!Number.isFinite(bucket.bucketStartMs)) {
    return null
  }
  const match = HOUR_BUCKET_KEY_RE.exec(bucket.bucketKey)
  if (match) {
    const wallAsUtcMs = Date.UTC(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      Number(match[4]),
      match[5] ? Number(match[5]) : 0
    )
    const offsetMin = Math.round((wallAsUtcMs - bucket.bucketStartMs) / 60_000)
    if (offsetMin >= -720 && offsetMin <= 840) {
      return offsetMin
    }
  }
  return -new Date(bucket.bucketStartMs).getTimezoneOffset()
}

function formatUtcOffsetMinutes(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const abs = Math.abs(offsetMinutes)
  const hours = Math.floor(abs / 60)
  const minutes = abs % 60
  return minutes === 0 ? `UTC${sign}${hours}` : `UTC${sign}${hours}:${pad2(minutes)}`
}

export function formatSeriesBucketLabel(
  bucket: Pick<UsageDashboardSeriesBucket, 'bucketKey' | 'bucketStartMs'>,
  granularity: 'hour' | 'day',
  intlLocale: string,
  series?: readonly Pick<UsageDashboardSeriesBucket, 'bucketKey' | 'bucketStartMs'>[]
): string {
  const isZh = intlLocale.toLowerCase().startsWith('zh')
  if (granularity === 'hour') {
    const label = baseHourLabel(bucket, isZh)
    if (series) {
      const peers = series.filter(
        (other) =>
          other.bucketStartMs !== bucket.bucketStartMs && baseHourLabel(other, isZh) === label
      )
      if (peers.length > 0) {
        const selfOffset = inferBucketUtcOffsetMinutes(bucket)
        if (
          selfOffset !== null &&
          peers.some((peer) => inferBucketUtcOffsetMinutes(peer) !== selfOffset)
        ) {
          return `${label} (${formatUtcOffsetMinutes(selfOffset)})`
        }
        const dayMatch = HOUR_BUCKET_KEY_RE.exec(bucket.bucketKey)
        if (dayMatch) {
          return `${dayMatch[2]}/${dayMatch[3]} ${label}`
        }
      }
    }
    return label
  }
  const dayMatch = CALENDAR_DAY_RE.exec(bucket.bucketKey)
  if (dayMatch) {
    return `${dayMatch[2]}/${dayMatch[3]}`
  }
  const date = new Date(bucket.bucketStartMs)
  return `${pad2(date.getMonth() + 1)}/${pad2(date.getDate())}`
}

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
  const base = `${formatLocalDayKey(date)}T${pad2(date.getHours())}`
  const minutes = date.getMinutes()
  return minutes === 0 ? base : `${base}:${pad2(minutes)}`
}

/** Aligns any epoch timestamp down to its exact UTC hour boundary (immune to DST ambiguity). */
export function alignToUtcHourMs(ms: number): number {
  return Math.floor(ms / HOUR_MS) * HOUR_MS
}

/** Aligns any timestamp to the start of its local natural hour (preserves UTC+05:30 / UTC+05:45 and DST). */
export function alignToLocalHourMs(ms: number): number {
  const dt = new Date(ms)
  const localOffsetWithinHourMs =
    (dt.getMinutes() * 60 + dt.getSeconds()) * 1000 + dt.getMilliseconds()
  return ms - localOffsetWithinHourMs
}

/** Aligns a timestamp down to the latest bucket boundary matching a host's sub-hour phase modulo HOUR_MS. */
export function alignToHourPhaseMs(ms: number, phaseMs: number): number {
  const normalizedPhase = ((phaseMs % HOUR_MS) + HOUR_MS) % HOUR_MS
  return Math.floor((ms - normalizedPhase) / HOUR_MS) * HOUR_MS + normalizedPhase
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

export function buildEmptyHourlyBucketsAnchored(
  endHourStartMs: number
): UsageDashboardSeriesBucket[] {
  const buckets: UsageDashboardSeriesBucket[] = []
  for (let offset = 23; offset >= 0; offset -= 1) {
    const startMs = endHourStartMs - offset * HOUR_MS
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

export function buildEmptySeriesBuckets(
  range: UsageDashboardRange,
  nowMs: number
): UsageDashboardSeriesBucket[] {
  if (range === '24h') {
    return buildEmptyHourlyBucketsAnchored(alignToLocalHourMs(nowMs))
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

export function hasFilteredBucketActivity(
  bucket: UsageDashboardSeriesBucket,
  filterProvider: UsageDashboardProviderId | null
): boolean {
  for (const pid of USAGE_DASHBOARD_PROVIDER_ORDER) {
    const entry = bucket.byProvider[pid]
    if (!entry || (filterProvider && pid !== filterProvider)) {
      continue
    }
    if (entry.tokens > 0 || entry.costUsd > 0 || entry.cacheSavingsUsd > 0) {
      return true
    }
  }
  return false
}

export function hasMatchingProviderActivity(
  responses: readonly UsageDashboardQueryResponse[],
  filterProvider: UsageDashboardProviderId | null
): boolean {
  return responses.some((res) =>
    res.providers.some(
      (p) =>
        (!filterProvider || p.provider === filterProvider) &&
        (p.totalProcessedTokens > 0 || p.costUsd > 0 || p.sessionCount > 0)
    )
  )
}

/** Attributes legacy-only providers and days when modern and legacy responses are mixed. */
export function computePartialDailyCostMeta(
  modernResponses: readonly UsageDashboardQueryResponse[],
  legacyResponses: readonly UsageDashboardQueryResponse[],
  filterProvider: UsageDashboardProviderId | null
): {
  readonly legacyOnlyDailyCostProviders: readonly UsageDashboardProviderId[]
  readonly legacyOnlyDailyCostBucketKeys: readonly string[]
} {
  const modernProviders = new Set<UsageDashboardProviderId>()
  const modernActiveBuckets = new Set<string>()
  for (const res of modernResponses) {
    for (const p of res.providers) {
      if (
        (!filterProvider || p.provider === filterProvider) &&
        (p.totalProcessedTokens > 0 || p.costUsd > 0 || p.sessionCount > 0)
      ) {
        modernProviders.add(p.provider)
      }
    }
    for (const b of res.series) {
      if (hasFilteredBucketActivity(b, filterProvider)) {
        modernActiveBuckets.add(b.bucketKey)
      }
    }
  }
  const legacyOnlyProviders = new Set<UsageDashboardProviderId>()
  const legacyOnlyBuckets = new Set<string>()
  for (const res of legacyResponses) {
    for (const p of res.providers) {
      if (
        (!filterProvider || p.provider === filterProvider) &&
        (p.totalProcessedTokens > 0 || p.costUsd > 0 || p.sessionCount > 0) &&
        !modernProviders.has(p.provider)
      ) {
        legacyOnlyProviders.add(p.provider)
      }
    }
    for (const b of res.series) {
      if (hasFilteredBucketActivity(b, filterProvider) && !modernActiveBuckets.has(b.bucketKey)) {
        legacyOnlyBuckets.add(b.bucketKey)
      }
    }
  }
  return {
    legacyOnlyDailyCostProviders: [...legacyOnlyProviders],
    legacyOnlyDailyCostBucketKeys: [...legacyOnlyBuckets]
  }
}
