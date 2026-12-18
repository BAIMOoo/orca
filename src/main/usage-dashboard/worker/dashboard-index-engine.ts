import { join } from 'node:path'
import { USAGE_DASHBOARD_PROVIDERS } from '../../../shared/usage-dashboard/constants'
import type {
  UsageDashboardProviderId,
  UsageDashboardScope
} from '../../../shared/usage-dashboard/types'
import { createUsageWorktreeResolver } from '../../usage/worktree-attribution/usage-worktree-resolver'
import { publicationNeedsProjection } from '../maintenance/publication-boundary'
import { usageKey } from '../usage-dashboard-event'
import { readPublication, type LedgerPublicationSnapshot } from '../ledger/ledger-publication-store'
import { meta, setMeta, integer, transaction } from '../ledger/ledger-sql'
import { publicationDirtyWatermark } from '../ledger/ledger-dirty-store'
import type { UsageDashboardLedger } from '../ledger/ledger-store'
import { publishUsageDashboard, projectReportBlocks } from '../project/block-publisher'
import type { ReportBlockTarget } from '../project/report-block-projector'
import { reattributeByCatalog } from '../project/catalog-reattribution'
import { reconcileProvider } from '../ingest/reconcile-sources'
import { externalAgyRootId } from '../ingest/source-discovery'
import { ExcludedSources, removeExternalSources } from '../ingest/admitted-sources'
import { targetsChanged } from './dashboard-index-target-changed'
import type { IndexCommand, IndexResult } from './dashboard-index-protocol'

const noDiagnostics = {
  zstFilesScanned: 0,
  zstFilesSkipped: 0,
  corruptFilesSkipped: 0,
  scanDurationMs: 0
}

export class DashboardIndexEngine {
  private snapshot: LedgerPublicationSnapshot | null
  private admitted: boolean
  private readonly targets = new Map<string, ReportBlockTarget>()
  private active: AbortController | null = null
  private readonly excluded = new ExcludedSources()

  constructor(
    private readonly ledger: UsageDashboardLedger,
    private readonly publish: (
      snapshot: LedgerPublicationSnapshot,
      admitted: boolean,
      nextFutureMs?: number
    ) => void,
    private readonly watchRoots?: (
      provider: UsageDashboardProviderId,
      paths: string[],
      admitted: boolean
    ) => void
  ) {
    this.snapshot = readPublication(ledger.db)
    const saved = ledger.db.prepare("SELECT value FROM meta WHERE key = 'all_scope_admitted'").get()
    this.admitted = saved
      ? saved.value === '1'
      : (this.snapshot?.blocks.some((block) => block.scope === 'all') ?? false)
    for (const block of this.snapshot?.blocks ?? []) {
      this.targets.set(`${block.scope}:${block.provider}`, {
        scope: block.scope,
        provider: block.provider,
        coverage: block.coverage,
        degradedReasons: block.degradedReasons,
        diagnostics: block.diagnostics,
        observedAtMs:
          block.coverage === 'building'
            ? 0
            : (this.snapshot?.publication.manifest.find(
                (entry) => entry.scope === block.scope && entry.provider === block.provider
              )?.observedAtMs ?? 0)
      })
    }
    if (!this.admitted) {
      if (this.snapshot?.blocks.some((block) => block.scope === 'all')) {
        this.revoke()
      } else {
        this.purgeAllPublications()
      }
    }
  }

  get initial() {
    return { snapshot: this.snapshot, admitted: this.admitted, nextFutureMs: this.nextFutureMs() }
  }

  private nextFutureMs(): number | undefined {
    const row = this.ledger.db
      .prepare('SELECT MIN(event_ms) AS next_ms FROM fact WHERE event_ms > ?')
      .get(this.snapshot?.publication.asOfMs ?? Date.now())
    return typeof row?.next_ms === 'number' ? row.next_ms : undefined
  }
  private get scopes(): UsageDashboardScope[] {
    return this.admitted ? ['orca', 'all'] : ['orca']
  }
  private blockTargets(
    scopes = this.scopes,
    providers: readonly UsageDashboardProviderId[] = USAGE_DASHBOARD_PROVIDERS
  ) {
    return scopes.flatMap((scope) =>
      providers.map(
        (provider): ReportBlockTarget =>
          this.targets.get(`${scope}:${provider}`) ?? {
            scope,
            provider,
            coverage: 'building',
            diagnostics: noDiagnostics,
            observedAtMs: 0
          }
      )
    )
  }
  private commit(
    nowMs: number,
    lastReconciledMs = this.snapshot?.publication.lastReconciledMs ?? 0
  ) {
    const indexedAtMs = Date.now()
    this.snapshot = publishUsageDashboard(this.ledger.db, {
      nowMs,
      indexedAtMs,
      lastReconciledMs,
      targets: this.blockTargets()
    })
    this.publish(this.snapshot, this.admitted, this.nextFutureMs())
  }
  private revoke() {
    this.admitted = false
    const { db } = this.ledger
    setMeta(db, 'all_scope_admitted', '0')
    for (const row of db
      .prepare(`
      SELECT s.file_id, s.file_gen FROM source s
      WHERE EXISTS (SELECT 1 FROM source_path p WHERE p.file_id = s.file_id AND p.root_id = ?)
      AND NOT EXISTS (SELECT 1 FROM source_path p WHERE p.file_id = s.file_id AND p.root_id <> ?)
    `)
      .all(externalAgyRootId, externalAgyRootId)) {
      this.ledger.removeSource(integer(row, 'file_id'), integer(row, 'file_gen'))
    }
    db.prepare('DELETE FROM source_path WHERE root_id = ?').run(externalAgyRootId)
    removeExternalSources(this.ledger)
    this.excluded.clear()
    for (const key of this.targets.keys()) {
      if (key.startsWith('all:')) {
        this.targets.delete(key)
      }
    }
    this.commit(Math.max(Date.now(), this.snapshot?.publication.asOfMs ?? 0))
    this.purgeAllPublications()
  }
  private purgeAllPublications() {
    const { db } = this.ledger
    if (db.prepare("SELECT 1 FROM published_block WHERE scope = 'all' LIMIT 1").get()) {
      transaction(db, () => {
        db.exec(
          "DELETE FROM publication WHERE is_current = 0; DELETE FROM published_block WHERE scope = 'all'"
        )
      })
    }
  }
  interrupt(): void {
    this.active?.abort()
  }
  async run(command: Exclude<IndexCommand, { operation: 'shutdown' }>): Promise<IndexResult> {
    if (command.operation === 'revokeAll') {
      this.revoke()
      return { blocks: this.snapshot?.blocks ?? [], parsedBytes: 0 }
    }
    if (command.operation === 'rollover') {
      const now = Math.max(Date.now(), this.snapshot?.publication.asOfMs ?? 0)
      if (this.snapshot && publicationNeedsProjection(this.snapshot, now, this.nextFutureMs())) {
        this.commit(now)
      }
      return { blocks: this.snapshot?.blocks ?? [], parsedBytes: 0 }
    }
    const controller = new AbortController()
    this.active = controller
    try {
      return await this.reconcile(command, controller.signal)
    } finally {
      this.active = null
    }
  }
  private async reconcile(
    command: Exclude<IndexCommand, { operation: 'shutdown' | 'revokeAll' | 'rollover' }>,
    signal: AbortSignal
  ): Promise<IndexResult> {
    const { db } = this.ledger
    const { catalog, rootsSnapshot, nowMs } = command
    const admitted =
      command.operation === 'setAllScopeAdmitted'
        ? command.allScopeAdmitted
        : this.admitted || command.allScopeAdmitted
    const admissionChanged = this.admitted !== admitted
    if (admissionChanged && !admitted) {
      this.revoke()
    }
    this.admitted = admitted
    if (admissionChanged) {
      setMeta(db, 'all_scope_admitted', this.admitted ? '1' : '0')
      this.excluded.clear()
    }
    const botPath = join(rootsSnapshot.home, '.orca', 'bots')
    const worktrees = [
      ...catalog.worktreesByRepo.flatMap(([repoId, worktrees]) =>
        worktrees.map((worktree) => ({ ...worktree, repoId }))
      ),
      { path: botPath, repoId: botPath, worktreeId: botPath, displayName: 'Bots' }
    ]
    const catalogFingerprint = usageKey(JSON.stringify(worktrees.map((worktree) => worktree.path)))
    const resolveOrca = await createUsageWorktreeResolver(worktrees)
    const previousCatalog = meta(db, 'catalog_fingerprint')
    const catalogChanged = previousCatalog !== catalogFingerprint
    const force =
      command.operation === 'verify' || (command.operation === 'projectAt' && command.forceRefresh)
    if (catalogChanged || force) {
      // The old fingerprint remains durable until every affected provider finishes.
      reattributeByCatalog(db, previousCatalog, resolveOrca)
      this.excluded.clear()
      if (!this.admitted) {
        removeExternalSources(this.ledger)
      }
    }
    const providers = new Set(admissionChanged ? USAGE_DASHBOARD_PROVIDERS : command.providers)
    if (catalogChanged) {
      for (const target of this.targets.values()) {
        if (target.coverage !== 'building') {
          providers.add(target.provider)
        }
      }
    }
    let parsedBytes = 0
    for (const provider of providers) {
      signal.throwIfAborted()
      const result = await reconcileProvider(
        this.ledger,
        rootsSnapshot,
        provider,
        this.admitted,
        resolveOrca,
        force && command.providers.includes(provider),
        signal,
        this.excluded
      )
      this.watchRoots?.(provider, result.watchDirs, this.admitted)
      parsedBytes += result.parsedBytes
      const observedAtMs = Date.now()
      for (const scope of this.scopes) {
        const partial = scope === 'orca' ? result.orcaPartial : result.partial
        const diagnostics = scope === 'orca' ? result.orcaDiagnostics : result.diagnostics
        const degradedReasons = [
          ...(partial ? ['source-unreadable'] : []),
          ...(diagnostics.corruptFilesSkipped ? ['corrupt-source'] : []),
          ...(diagnostics.zstFilesSkipped ? ['archive-skipped'] : [])
        ]
        const target: ReportBlockTarget = {
          scope,
          provider,
          coverage: degradedReasons.length ? 'partial' : 'complete',
          diagnostics,
          degradedReasons,
          observedAtMs
        }
        this.targets.set(`${scope}:${provider}`, target)
      }
    }
    signal.throwIfAborted()
    if (catalogChanged) {
      reattributeByCatalog(db, catalogFingerprint, resolveOrca)
    }
    const liveNow = Math.max(Date.now(), this.snapshot?.publication.asOfMs ?? 0)
    const projectionDue =
      !this.snapshot || publicationNeedsProjection(this.snapshot, liveNow, this.nextFutureMs())
    const targetChanged = targetsChanged(this.snapshot, this.blockTargets())
    const lastReconciledMs =
      providers.size === USAGE_DASHBOARD_PROVIDERS.length ? Date.now() : undefined
    if (
      admissionChanged ||
      targetChanged ||
      (lastReconciledMs !== undefined &&
        lastReconciledMs !== this.snapshot?.publication.lastReconciledMs) ||
      publicationDirtyWatermark(db) ||
      projectionDue ||
      force ||
      !this.snapshot
    ) {
      this.commit(liveNow, lastReconciledMs)
    }
    const scopes =
      'scopes' in command
        ? command.scopes.filter((scope) => scope === 'orca' || this.admitted)
        : this.scopes
    const result: IndexResult = {
      blocks: projectReportBlocks(db, this.blockTargets(scopes, command.providers), nowMs),
      parsedBytes
    }
    if (command.operation === 'verify') {
      result.verifyId = command.verifyId
    }
    return result
  }
}
