import type { ChatMarginTreeModel } from './chat-margins-contracts'
import type { ChatMarginsCopy } from './chat-margins-i18n'

const EN_SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec'
] as const

const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export function normalizeSessionCreatedAt(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null
  }
  const truncated = Math.floor(value)
  return truncated > 0 ? truncated : null
}

// Strictly match the current node and session ID; never fall back to root or other timestamps.
export function resolveCurrentSessionCreatedAt(
  tree: Pick<ChatMarginTreeModel, 'currentNodeId' | 'nodes'> | null | undefined,
  sessionId: string
): number | null {
  if (!tree || !sessionId) {
    return null
  }
  const currentNode = tree.nodes.find(
    (node) => node.id === tree.currentNodeId && node.sessionId === sessionId
  )
  return normalizeSessionCreatedAt(currentNode?.createdAt)
}

export function formatMemoCreatedShort(
  createdAt: number,
  nowMs: number,
  copy: Pick<ChatMarginsCopy, 'locale' | 'memoCreatedPrefix'>
): string {
  const created = new Date(createdAt)
  const now = new Date(nowMs)
  const year = created.getFullYear()
  const monthIndex = created.getMonth()
  const month = pad2(monthIndex + 1)
  const day = created.getDate()
  const dayPadded = pad2(day)
  const hhmm = `${pad2(created.getHours())}:${pad2(created.getMinutes())}`
  const sameYear = year === now.getFullYear()

  if (copy.locale === 'zh') {
    const datePart = sameYear ? `${month}-${dayPadded}` : `${year}-${month}-${dayPadded}`
    return `${copy.memoCreatedPrefix} ${datePart} ${hhmm}`
  }

  if (sameYear) {
    const monthName = EN_SHORT_MONTHS[monthIndex] ?? month
    return `${copy.memoCreatedPrefix} ${monthName} ${day}, ${hhmm}`
  }

  return `${copy.memoCreatedPrefix} ${year}-${month}-${dayPadded} ${hhmm}`
}

export function formatMemoCreatedFullLocal(createdAt: number): string {
  const created = new Date(createdAt)
  const datePart = `${created.getFullYear()}-${pad2(created.getMonth() + 1)}-${pad2(created.getDate())}`
  const timePart = `${pad2(created.getHours())}:${pad2(created.getMinutes())}:${pad2(created.getSeconds())}`
  return `${datePart} ${timePart}`
}

export function formatMemoRelativeAge(
  createdAt: number,
  nowMs: number,
  copy: Pick<ChatMarginsCopy, 'locale' | 'memoCreatedJustNow'>
): string {
  const diffMs = nowMs - createdAt
  // Clamp slight remote clock lead or sub-minute intervals to a non-negative "just now".
  if (!Number.isFinite(diffMs) || diffMs < MINUTE_MS) {
    return copy.memoCreatedJustNow
  }
  if (diffMs < HOUR_MS) {
    const minutes = Math.floor(diffMs / MINUTE_MS)
    return copy.locale === 'zh' ? `${minutes} 分钟前` : `${minutes}m ago`
  }
  if (diffMs < DAY_MS) {
    const hours = Math.floor(diffMs / HOUR_MS)
    return copy.locale === 'zh' ? `${hours} 小时前` : `${hours}h ago`
  }
  const days = Math.floor(diffMs / DAY_MS)
  if (days < 30) {
    return copy.locale === 'zh' ? `${days} 天前` : `${days}d ago`
  }
  if (days < 365) {
    const months = Math.min(11, Math.floor(days / 30))
    return copy.locale === 'zh' ? `${months} 个月前` : `${months}mo ago`
  }
  const years = Math.floor(days / 365)
  return copy.locale === 'zh' ? `${years} 年前` : `${years}y ago`
}

export function formatMemoCreatedDetail(
  createdAt: number,
  nowMs: number,
  copy: Pick<ChatMarginsCopy, 'locale' | 'memoCreatedDetailPrefix' | 'memoCreatedJustNow'>
): string {
  const fullLocal = formatMemoCreatedFullLocal(createdAt)
  const relative = formatMemoRelativeAge(createdAt, nowMs, copy)
  return copy.locale === 'zh'
    ? `${copy.memoCreatedDetailPrefix}${fullLocal}（${relative}）`
    : `${copy.memoCreatedDetailPrefix}${fullLocal} (${relative})`
}

export type SessionMemoCreatedDisplay = {
  state: 'ready' | 'loading' | 'unknown'
  shortLabel: string
  detail: string | null
  isoDateTime: string | null
}

export function buildSessionMemoCreatedDisplay(args: {
  createdAt: number | null | undefined
  loading: boolean
  nowMs: number
  copy: ChatMarginsCopy
}): SessionMemoCreatedDisplay {
  const validCreatedAt = normalizeSessionCreatedAt(args.createdAt)
  if (validCreatedAt !== null) {
    return {
      state: 'ready',
      shortLabel: formatMemoCreatedShort(validCreatedAt, args.nowMs, args.copy),
      detail: formatMemoCreatedDetail(validCreatedAt, args.nowMs, args.copy),
      isoDateTime: new Date(validCreatedAt).toISOString()
    }
  }
  if (args.loading) {
    return {
      state: 'loading',
      shortLabel: '',
      detail: null,
      isoDateTime: null
    }
  }
  return {
    state: 'unknown',
    shortLabel: args.copy.memoCreatedUnknown,
    detail: args.copy.memoCreatedUnknown,
    isoDateTime: null
  }
}

export function buildMemoHeadTitle(dragTitle: string, createdDetail: string | null): string {
  return createdDetail ? `${createdDetail}\n${dragTitle}` : dragTitle
}

export function buildMemoTriggerTitle(args: {
  compact: boolean
  regionLabel: string
  createdDetail: string | null
}): string | undefined {
  if (args.compact) {
    return args.createdDetail ? `${args.regionLabel} · ${args.createdDetail}` : args.regionLabel
  }
  return args.createdDetail ?? undefined
}
