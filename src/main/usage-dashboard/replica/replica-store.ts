import type SyncDatabase from '../../sqlite/sync-database'
import { integer, text, transaction } from '../ledger/ledger-sql'
import { usageDashboardReplicaSchema } from '../../../shared/usage-dashboard/replica-protocol'
import type {
  UsageDashboardReplica,
  UsageDashboardReplicaHostBinding,
  UsageDashboardEvictReplicaHostRequest,
  UsageDashboardReplicaClearCounts
} from '../../../shared/usage-dashboard/replica-types'
import { openReplicaDatabase, ReplicaError } from './replica-db'

export const REPLICA_DISK_BUDGET_BYTES = 16 * 1024 * 1024
const WAL_INDEX_BYTES = 32 * 1024

export class ReplicaStore {
  private readonly pageSize: number
  private readonly budgetPages: number

  static open(baseDir: string, budgetBytes = REPLICA_DISK_BUDGET_BYTES): ReplicaStore {
    const db = openReplicaDatabase(baseDir)
    try {
      const store = new ReplicaStore(db, budgetBytes)
      store.mutate(() => store.evictToBudget())
      return store
    } catch (error) {
      db.close()
      throw error
    }
  }

  private constructor(
    private readonly db: SyncDatabase,
    budgetBytes: number
  ) {
    this.pageSize = Number(db.pragma('page_size', { simple: true }))
    this.budgetPages = Math.floor((budgetBytes - WAL_INDEX_BYTES) / this.pageSize)
  }

  private mutate<T>(work: () => T): T {
    this.checkpoint()
    const result = transaction(this.db, () => {
      const value = work()
      const freePages = this.freePages()
      if (freePages) {
        this.db.exec(`PRAGMA incremental_vacuum(${freePages})`)
      }
      return value
    })
    this.checkpoint()
    return result
  }

  private checkpoint(): void {
    const result = this.db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()
    if (result && Number(result.busy) !== 0) {
      throw new ReplicaError('busy')
    }
  }

  private freePages(): number {
    return Number(this.db.pragma('freelist_count', { simple: true }))
  }

  private livePages(): number {
    return Number(this.db.pragma('page_count', { simple: true })) - this.freePages()
  }

  private accessTime(): number {
    const row = this.db.prepare('SELECT MAX(last_accessed_at_ms) AS last FROM replica_block').get()
    return Math.max(Date.now(), row?.last == null ? 0 : Number(row.last) + 1)
  }

  private ensureBinding(binding: UsageDashboardReplicaHostBinding, rotate: boolean): boolean {
    const { profileId, hostIdentity, tenantKey, pairingEpoch, authEpoch } = binding
    const host = this.db
      .prepare(
        'SELECT tenant_key, pairing_epoch, auth_epoch, all_admitted FROM replica_host WHERE profile_id = ? AND host_identity = ?'
      )
      .get(profileId, hostIdentity)
    if (host) {
      if (
        host.tenant_key === tenantKey &&
        host.pairing_epoch === pairingEpoch &&
        host.auth_epoch === authEpoch
      ) {
        return host.all_admitted === 1
      }
      if (!rotate) {
        throw new ReplicaError('binding-changed')
      }
      this.db
        .prepare('DELETE FROM replica_host WHERE profile_id = ? AND host_identity = ?')
        .run(profileId, hostIdentity)
    }
    this.db
      .prepare(
        'INSERT INTO replica_host (profile_id, host_identity, tenant_key, pairing_epoch, auth_epoch) VALUES (?, ?, ?, ?, ?)'
      )
      .run(profileId, hostIdentity, tenantKey, pairingEpoch, authEpoch)
    return false
  }

  readReplicas(binding: UsageDashboardReplicaHostBinding): UsageDashboardReplica[] {
    return this.mutate(() => {
      const admitted = this.ensureBinding(binding, true)
      const { profileId, hostIdentity } = binding
      const rows = this.db
        .prepare(
          "SELECT payload FROM replica_block WHERE profile_id = ? AND host_identity = ? AND (scope = 'orca' OR ? = 1)"
        )
        .all(profileId, hostIdentity, Number(admitted))
      const accessed = this.accessTime()
      const replicas = rows.map((row) => {
        try {
          return usageDashboardReplicaSchema.parse(JSON.parse(text(row, 'payload')))
        } catch {
          throw new ReplicaError('corrupt')
        }
      })
      this.db
        .prepare(
          "UPDATE replica_block SET last_accessed_at_ms = ? WHERE profile_id = ? AND host_identity = ? AND (scope = 'orca' OR ? = 1)"
        )
        .run(accessed, profileId, hostIdentity, Number(admitted))
      this.evictToBudget()
      return replicas
    })
  }

  writeReplica(
    binding: UsageDashboardReplicaHostBinding,
    replica: UsageDashboardReplica
  ): { evictedBlocks: number } {
    const checked = usageDashboardReplicaSchema.parse(replica)
    const payload = JSON.stringify(checked)
    if (Buffer.byteLength(payload) > this.budgetPages * this.pageSize) {
      throw new ReplicaError('budget-exceeded')
    }
    const { scope, provider } = checked.kind === 'v2' ? checked.block : checked
    const slice = checked.kind === 'v2' ? 'v2' : checked.range
    return this.mutate(() => {
      const admitted = this.ensureBinding(binding, false)
      if (scope === 'all' && !admitted) {
        throw new ReplicaError('scope-revoked')
      }
      this.db
        .prepare(`INSERT INTO replica_block (profile_id, host_identity, scope, provider, slice, payload, last_accessed_at_ms)
        VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (profile_id, host_identity, scope, provider, slice)
        DO UPDATE SET payload = excluded.payload, last_accessed_at_ms = excluded.last_accessed_at_ms`)
        .run(
          binding.profileId,
          binding.hostIdentity,
          scope,
          provider,
          slice,
          payload,
          this.accessTime()
        )
      const id = this.db
        .prepare(
          'SELECT id FROM replica_block WHERE profile_id = ? AND host_identity = ? AND scope = ? AND provider = ? AND slice = ?'
        )
        .get(binding.profileId, binding.hostIdentity, scope, provider, slice)!
      return { evictedBlocks: this.evictToBudget(integer(id, 'id')) }
    })
  }

  private evictToBudget(protectedId?: number): number {
    // Free pages are reclaimed in the same transaction, including overflow pages of whole blocks.
    let evicted = 0
    while (this.livePages() > this.budgetPages) {
      const oldest = this.db
        .prepare(
          'SELECT id FROM replica_block WHERE id != ? ORDER BY last_accessed_at_ms, id LIMIT 1'
        )
        .get(protectedId ?? -1)
      if (oldest) {
        this.db.prepare('DELETE FROM replica_block WHERE id = ?').run(integer(oldest, 'id'))
        evicted++
      } else {
        throw new ReplicaError('budget-exceeded')
      }
    }
    return evicted
  }

  evictHost({
    profileId,
    hostIdentity
  }: UsageDashboardEvictReplicaHostRequest): UsageDashboardReplicaClearCounts {
    return this.mutate(() => {
      const blocks = this.db
        .prepare('DELETE FROM replica_block WHERE profile_id = ? AND host_identity = ?')
        .run(profileId, hostIdentity)
      this.db
        .prepare('DELETE FROM replica_host WHERE profile_id = ? AND host_identity = ?')
        .run(profileId, hostIdentity)
      return { clearedBlocks: Number(blocks.changes), clearedHosts: blocks.changes ? 1 : 0 }
    })
  }

  setAllScopeAdmitted(binding: UsageDashboardReplicaHostBinding, admitted: boolean): void {
    this.mutate(() => {
      this.ensureBinding(binding, false)
      this.db
        .prepare(
          'UPDATE replica_host SET all_admitted = ? WHERE profile_id = ? AND host_identity = ?'
        )
        .run(Number(admitted), binding.profileId, binding.hostIdentity)
      if (!admitted) {
        this.evictHostScope(binding)
      }
      this.evictToBudget()
    })
  }

  private evictHostScope(binding: UsageDashboardReplicaHostBinding): void {
    this.db
      .prepare(
        "DELETE FROM replica_block WHERE profile_id = ? AND host_identity = ? AND scope = 'all'"
      )
      .run(binding.profileId, binding.hostIdentity)
  }

  clearAll(profileId: string): UsageDashboardReplicaClearCounts {
    return this.mutate(() => {
      const hosts = this.db
        .prepare(
          'SELECT COUNT(DISTINCT host_identity) AS count FROM replica_block WHERE profile_id = ?'
        )
        .get(profileId)!
      const blocks = this.db
        .prepare('DELETE FROM replica_block WHERE profile_id = ?')
        .run(profileId)
      this.db.prepare('DELETE FROM replica_host WHERE profile_id = ?').run(profileId)
      return { clearedBlocks: Number(blocks.changes), clearedHosts: integer(hosts, 'count') }
    })
  }

  close(): void {
    this.db.close()
  }
}
