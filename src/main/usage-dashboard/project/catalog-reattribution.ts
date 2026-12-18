import type SyncDatabase from '../../sqlite/sync-database'
import type { UsageWorktreeResolver } from '../../usage/worktree-attribution/usage-worktree-resolver'
import { eventKeys, type LedgerEventKey } from '../ledger/ledger-source-store'
import { integer, setMeta, text, transaction } from '../ledger/ledger-sql'
import { markProjectionDirty } from '../ledger/ledger-dirty-store'
import { reclaimEventKeys } from './claim-engine'

export function reattributeByCatalog(
  db: SyncDatabase,
  catalogFingerprint: string,
  resolveOrca: UsageWorktreeResolver
): number {
  return transaction(db, () => {
    const keys: LedgerEventKey[] = []
    const cwds = db.prepare('SELECT cwd_id, normalized_cwd, resolved_orca FROM cwd').all()
    const update = db.prepare(
      'UPDATE cwd SET resolved_orca = ?, catalog_version = ? WHERE cwd_id = ?'
    )
    const candidates = db.prepare(
      'SELECT DISTINCT provider, event_key FROM candidate WHERE cwd_id = ?'
    )
    for (const row of cwds) {
      const cwdId = integer(row, 'cwd_id')
      const resolved = Number(Boolean(resolveOrca(text(row, 'normalized_cwd'))))
      if (resolved !== integer(row, 'resolved_orca')) {
        keys.push(...eventKeys(candidates.all(cwdId)))
      }
      update.run(resolved, catalogFingerprint, cwdId)
    }
    setMeta(db, 'catalog_fingerprint', catalogFingerprint)
    if (keys.length) {
      reclaimEventKeys(db, keys, ['orca'])
      markProjectionDirty(db)
    }
    return new Set(keys.map((key) => JSON.stringify([key.provider, key.eventKey]))).size
  })
}
