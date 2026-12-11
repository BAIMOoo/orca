import { listHiddenByRailPage } from '@/components/app-rail/app-rail-navigation'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
import type {
  MinimalSidebarDeviceScope,
  MinimalSidebarRow,
  MinimalSidebarSettlementMaps,
  MinimalSidebarStatus
} from './minimal-sidebar-types'

export function isUrgentStatus(status: MinimalSidebarStatus): boolean {
  return status === 'failed' || status === 'needs_you' || status === 'done_unread'
}

export function matchesMinimalSidebarQuery(row: MinimalSidebarRow, query: string): boolean {
  const trimmed = query.trim().toLowerCase()
  if (!trimmed) {
    return true
  }
  const tokens = trimmed.split(/\s+/)
  const haystack = [
    row.title,
    row.summary,
    row.question ?? '',
    row.botName ?? '',
    row.hostLabel,
    row.hostId,
    row.repoName,
    row.branch,
    row.contextLabel ?? '',
    row.itemNumber !== undefined ? `#${row.itemNumber}` : ''
  ]
    .join(' ')
    .toLowerCase()
  return tokens.every((token) => haystack.includes(token))
}

function isRowAttentionVisible(
  row: MinimalSidebarRow,
  settlement?: MinimalSidebarSettlementMaps
): boolean {
  if (row.status === 'failed' || row.status === 'needs_you') {
    return true
  }
  const key = minimalSidebarRowSettlementKey(row)
  const settledAt = settlement?.settledRows?.[key]
  if (row.status === 'done_unread') {
    return settledAt === undefined || row.lastActivityAt > settledAt
  }
  if (row.status === 'idle') {
    const unsettledAt = settlement?.unsettledRows?.[key]
    return unsettledAt !== undefined && (settledAt === undefined || unsettledAt > settledAt)
  }
  return false
}

export function filterMinimalSidebarRows(
  rows: readonly MinimalSidebarRow[],
  options: {
    readonly activeDevice: MinimalSidebarDeviceScope
    readonly onlyAttention: boolean
    readonly query: string
    readonly unsettledRows?: Readonly<Record<string, number>>
    readonly settledRows?: Readonly<Record<string, number>>
  }
): readonly MinimalSidebarRow[] {
  return rows.filter((row) => {
    if (options.activeDevice !== 'all' && row.hostId !== options.activeDevice) {
      return false
    }
    if (options.onlyAttention && !isRowAttentionVisible(row, options)) {
      return false
    }
    return matchesMinimalSidebarQuery(row, options.query)
  })
}

export function splitHighlightSegments(
  text: string,
  query: string
): readonly { readonly text: string; readonly match: boolean; readonly start: number }[] {
  const trimmed = query.trim()
  if (!trimmed || !text) {
    return [{ text, match: false, start: 0 }]
  }
  const tokens = trimmed
    .split(/\s+/)
    .filter(Boolean)
    .map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (tokens.length === 0) {
    return [{ text, match: false, start: 0 }]
  }
  const pattern = new RegExp(`(${tokens.join('|')})`, 'gi')
  const segments: { text: string; match: boolean; start: number }[] = []
  let lastIndex = 0
  for (const match of text.matchAll(pattern)) {
    const start = match.index
    if (start > lastIndex) {
      segments.push({ text: text.slice(lastIndex, start), match: false, start: lastIndex })
    }
    if (match[0].length > 0) {
      segments.push({ text: match[0], match: true, start })
      lastIndex = start + match[0].length
    }
  }
  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), match: false, start: lastIndex })
  }
  return segments.length > 0 ? segments : [{ text, match: false, start: 0 }]
}

export function formatCompactRelativeTime(timestamp: number, now = Date.now()): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    return ''
  }
  const elapsedMs = Math.max(0, now - timestamp)
  const minutes = Math.floor(elapsedMs / 60_000)
  if (minutes < 60) {
    return `${minutes}m`
  }
  const hours = Math.round(minutes / 60)
  if (hours < 24) {
    return `${hours}h`
  }
  const days = Math.round(hours / 24)
  return `${days}d`
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

export function canHandleMinimalSidebarSlashShortcut(
  event: KeyboardEvent,
  root: HTMLElement | null,
  workspaceListOpen: boolean,
  hiddenByRailPage = listHiddenByRailPage()
): boolean {
  if (
    !workspaceListOpen ||
    hiddenByRailPage ||
    event.defaultPrevented ||
    event.key !== '/' ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    isEditableElement(event.target)
  ) {
    return false
  }
  return (
    root !== null &&
    root.closest('[inert]') === null &&
    root.closest('[aria-hidden="true"]') === null
  )
}
