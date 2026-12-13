import type {
  MinimalSidebarBotProjectBinding,
  MinimalSidebarProjectDescriptor
} from './minimal-sidebar-project-catalog'
import { resolveFusedRowProjectKeys } from './minimal-sidebar-project-tree-rows'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
import type { MinimalSidebarRow } from './minimal-sidebar-types'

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

export function uniqueProjectSessionRows(rows: readonly MinimalSidebarRow[]): MinimalSidebarRow[] {
  const unique = new Map<string, MinimalSidebarRow>()
  for (const row of rows) {
    const { target } = row
    const key =
      target.kind === 'session' && target.isStructuredChat && target.sessionId
        ? `session:${row.hostId}\u0000${target.sessionId}`
        : minimalSidebarRowSettlementKey(row)
    const previous = unique.get(key)
    const parent = row.projectKey ?? ''
    const previousParent = previous?.projectKey ?? ''
    if (
      !previous ||
      parent.localeCompare(previousParent) < 0 ||
      (parent === previousParent && row.id.localeCompare(previous.id) < 0)
    ) {
      unique.set(
        key,
        key === minimalSidebarRowSettlementKey(row) ? row : { ...row, settlementKey: key }
      )
    }
  }
  return [...unique.values()]
}
