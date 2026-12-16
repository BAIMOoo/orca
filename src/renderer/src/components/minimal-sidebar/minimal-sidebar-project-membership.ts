import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  MinimalSidebarBotProjectBinding,
  MinimalSidebarProjectDescriptor
} from './minimal-sidebar-project-catalog'
import { resolveFusedRowProjectKeys } from './minimal-sidebar-project-tree-rows'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
import type { MinimalSidebarRow } from './minimal-sidebar-types'

export type MinimalSidebarSessionTabBinding = {
  readonly worktreeId: string
  readonly hostId: ExecutionHostId
  readonly tabId: string
  readonly sessionId: string | null
  readonly isStructuredChat: boolean
}

export function resolvePrimaryBotProject(
  row: MinimalSidebarRow,
  binding: MinimalSidebarBotProjectBinding | undefined,
  legacyBoundKeys: readonly string[] | undefined,
  catalog: ReadonlyMap<string, MinimalSidebarProjectDescriptor>
): MinimalSidebarProjectDescriptor | undefined {
  const preferred = resolveFusedRowProjectKeys(row, binding, legacyBoundKeys, catalog)
  const keys = preferred.length > 0 ? preferred : (binding?.allBoundProjectKeys ?? [])
  return keys
    .map((key) => catalog.get(key))
    .filter((project) => project !== undefined)
    .sort(
      (left, right) =>
        Number(right.hostId === row.hostId) - Number(left.hostId === row.hostId) ||
        left.projectKey.localeCompare(right.projectKey)
    )[0]
}

export function dedupeProjectSessionRows(rows: readonly MinimalSidebarRow[]): {
  readonly rows: MinimalSidebarRow[]
  readonly sessionTabBindingsBySettlementKey: ReadonlyMap<
    string,
    readonly MinimalSidebarSessionTabBinding[]
  >
} {
  const unique = new Map<string, MinimalSidebarRow>()
  const bindingsByKey = new Map<string, MinimalSidebarSessionTabBinding[]>()
  const seenBindingIdsByKey = new Map<string, Set<string>>()
  for (const row of rows) {
    const { target } = row
    const key =
      target.kind === 'session' && target.isStructuredChat && target.sessionId
        ? `session:${row.hostId}\u0000${target.sessionId}`
        : minimalSidebarRowSettlementKey(row)
    if (target.kind === 'session') {
      const bindingId = `${target.worktreeId}\u0000${target.hostId}\u0000${target.tabId}\u0000${target.sessionId ?? ''}\u0000${target.isStructuredChat ? '1' : '0'}`
      let seen = seenBindingIdsByKey.get(key)
      if (!seen) {
        seen = new Set()
        seenBindingIdsByKey.set(key, seen)
      }
      if (!seen.has(bindingId)) {
        seen.add(bindingId)
        let list = bindingsByKey.get(key)
        if (!list) {
          list = []
          bindingsByKey.set(key, list)
        }
        list.push({
          worktreeId: target.worktreeId,
          hostId: target.hostId,
          tabId: target.tabId,
          sessionId: target.sessionId,
          isStructuredChat: target.isStructuredChat
        })
      }
    }
    const previous = unique.get(key)
    if (!previous) {
      unique.set(
        key,
        key === minimalSidebarRowSettlementKey(row) ? row : { ...row, settlementKey: key }
      )
      continue
    }
    const parent = row.projectKey ?? ''
    const previousParent = previous.projectKey ?? ''
    const representative =
      parent.localeCompare(previousParent) < 0 ||
      (parent === previousParent && row.id.localeCompare(previous.id) < 0)
        ? row
        : previous
    unique.set(key, {
      ...representative,
      settlementKey: key,
      isPinned: row.isPinned || previous.isPinned,
      selected: row.selected || previous.selected
    })
  }
  return { rows: [...unique.values()], sessionTabBindingsBySettlementKey: bindingsByKey }
}

export function uniqueProjectSessionRows(rows: readonly MinimalSidebarRow[]): MinimalSidebarRow[] {
  return dedupeProjectSessionRows(rows).rows
}
