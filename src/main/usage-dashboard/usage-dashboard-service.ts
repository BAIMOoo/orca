import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  USAGE_DASHBOARD_PROVIDERS,
  UsageDashboardQueryParams
} from '../../shared/usage-dashboard/protocol'
import type {
  UsageDashboardProviderId,
  UsageDashboardQueryRequest,
  UsageDashboardQueryResponse
} from '../../shared/usage-dashboard/types'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import type { UsageStoreHost } from '../usage/usage-store-host'
import { createUsageWorktreeResolver } from '../usage/worktree-attribution/usage-worktree-resolver'
import { antigravitySources } from './antigravity-usage-scanner'
import { dashboardCodexSources } from './codex-zst-scanner'
import {
  dashboardClaudeSources,
  dashboardMuseSources,
  dashboardOpenCodeSources
} from './other-usage-sources'
import { supportsUsageZstd } from './read-usage-jsonl'
import { aggregateUsageDashboard, type DashboardEvent } from './usage-dashboard-aggregator'
import { UsageDashboardFileCache } from './usage-dashboard-file-cache'
import type { UsageDashboardSyncRequest } from '../../shared/usage-dashboard/sync-types'
import type { DashboardSyncPages } from './maintenance/dashboard-sync-pages'
import { DashboardIndexService } from './worker/dashboard-index-service'
import { DashboardIndexError } from './worker/dashboard-index-worker-client'

export class UsageDashboardService {
  private readonly cache: UsageDashboardFileCache
  private readonly index: DashboardIndexService
  private readonly unsubscribeDirtyHints?: () => void
  private pending: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly host: UsageStoreHost,
    private readonly home = homedir(),
    private readonly environment = process.env,
    workerPath?: string,
    pages?: DashboardSyncPages
  ) {
    this.cache = new UsageDashboardFileCache(host.userDataPath)
    this.index = new DashboardIndexService(host, home, environment, workerPath, pages)
    this.unsubscribeDirtyHints = host.subscribeDashboardDirtyHints?.((hint) =>
      this.notifyDirtyHint(hint)
    )
  }

  async query(raw: unknown): Promise<UsageDashboardQueryResponse> {
    const request = UsageDashboardQueryParams.parse(raw)
    const nowMs = request.nowMs ?? Date.now()
    try {
      return await this.index.query(request, nowMs)
    } catch (error) {
      if (!(error instanceof DashboardIndexError) || error.reason !== 'sqlite-unavailable') {
        throw error
      }
      const query = this.pending.then(() => this.scan(request, nowMs))
      this.pending = query.catch(() => {})
      return query
    }
  }

  getLatestPublication() {
    return this.index.getLatestPublication()
  }

  sync(request: UsageDashboardSyncRequest, caller = 'local') {
    return this.index.sync(request, caller)
  }

  verify(request: UsageDashboardSyncRequest) {
    return this.index.verify(request)
  }

  reconcile(providers?: UsageDashboardProviderId[]) {
    return this.index.reconcile(providers)
  }

  notifyDirtyHint(hint: {
    provider: UsageDashboardProviderId
    reason: string
    pathHint?: string
  }): void {
    this.index.notifyDirtyHint(hint)
  }

  setAllScopeAdmitted(admitted: boolean) {
    return this.index.setAllScopeAdmitted(admitted)
  }

  dispose() {
    this.unsubscribeDirtyHints?.()
    return this.index.dispose()
  }

  private async scan(request: UsageDashboardQueryRequest, nowMs: number) {
    const { host, home, environment } = this
    const started = performance.now()
    const all = request.scope === 'all'
    const provider = request.provider ?? 'all'
    const providers = provider === 'all' ? USAGE_DASHBOARD_PROVIDERS : [provider]
    const dataHome = environment.XDG_DATA_HOME?.trim() || join(home, '.local', 'share')
    const discover = {
      antigravity: () => antigravitySources(host.userDataPath, home, all),
      codex: () => dashboardCodexSources(host.userDataPath, home, environment.CODEX_HOME),
      claude: () => dashboardClaudeSources(host, home),
      opencode: () => dashboardOpenCodeSources(host, { ...environment, XDG_DATA_HOME: dataHome }),
      muse: () => dashboardMuseSources(join(dataHome, 'muse', 'sessions'))
    }
    host.signal.throwIfAborted()
    const [sources, catalog] = await Promise.all([
      Promise.all(providers.map((id) => discover[id]())).then((groups) => groups.flat()),
      all || provider === 'antigravity' ? null : host.readCatalog()
    ])
    const botPath = join(home, '.orca', 'bots')
    const resolveWorktree =
      catalog &&
      (await createUsageWorktreeResolver([
        ...catalog.worktreesByRepo.flatMap(([, worktrees]) => worktrees),
        { path: botPath, worktreeId: botPath, displayName: 'Bots' }
      ]))
    const diagnostics = {
      zstFilesScanned: 0,
      zstFilesSkipped: 0,
      corruptFilesSkipped: 0,
      scanDurationMs: 0
    }
    const files = new Set<string>()
    const retained = new Set<string>()
    const events = new Map<string, DashboardEvent>()
    const agyModels = new Map<string, string>()
    const museCwds = new Map<string, string>()
    await this.cache.load()
    for (const source of sources) {
      host.signal.throwIfAborted()
      if (source.compressed && !supportsUsageZstd) {
        diagnostics.zstFilesSkipped++
        continue
      }
      try {
        const result = await this.cache.read(
          source,
          files,
          request.forceRefresh ?? false,
          host.signal
        )
        if (!result) {
          continue
        }
        const { parsed } = result
        retained.add(result.key)
        if (parsed.corrupt) {
          diagnostics.corruptFilesSkipped++
        }
        if (parsed.archiveSkipped) {
          diagnostics.zstFilesSkipped++
        } else if (source.compressed && !result.cacheHit) {
          diagnostics.zstFilesScanned++
        }
        const museSession = source.museSession
        if (museSession && !museSession.isSubagent && parsed.sessionCwd) {
          museCwds.set(museSession.id, parsed.sessionCwd)
        }
        const inheritedCwd = museSession?.isSubagent ? museCwds.get(museSession.id) : undefined
        for (const event of parsed.events) {
          const cwd = event.cwd ?? inheritedCwd
          if (all || source.managed || (cwd && resolveWorktree?.(cwd))) {
            const rawModel =
              event.rawModel ??
              (event.inheritModel && source.agySession
                ? (agyModels.get(source.agySession) ?? null)
                : null)
            claimEvent(events, { ...event, provider: source.provider, rawModel })
          }
        }
        if (source.agySession && parsed.lastModel) {
          agyModels.set(source.agySession, parsed.lastModel)
        }
      } catch (error) {
        host.signal.throwIfAborted()
        if (!isDefinitiveAbsence(error)) {
          diagnostics.corruptFilesSkipped++
          if (source.compressed) {
            diagnostics.zstFilesSkipped++
          }
        }
      }
    }
    await this.cache.save(new Set(providers.filter((id) => all || id !== 'antigravity')), retained)
    diagnostics.scanDurationMs = Math.round(performance.now() - started)
    return aggregateUsageDashboard(events.values(), request, nowMs, diagnostics)
  }
}

function claimEvent(events: Map<string, DashboardEvent>, event: DashboardEvent) {
  const key = `${event.provider}:${event.key}`
  const existing = events.get(key)
  if (!existing) {
    events.set(key, event)
  } else if (event.provider === 'claude') {
    // Streaming copies can hold partial usage for the same response.
    existing.uncachedInputTokens = Math.max(existing.uncachedInputTokens, event.uncachedInputTokens)
    existing.cacheReadTokens = Math.max(existing.cacheReadTokens, event.cacheReadTokens)
    existing.cacheWriteTokens = Math.max(existing.cacheWriteTokens, event.cacheWriteTokens)
    existing.cacheWrite1hTokens = Math.max(existing.cacheWrite1hTokens, event.cacheWrite1hTokens)
    existing.outputTokens = Math.max(existing.outputTokens, event.outputTokens)
    existing.contextTokens =
      existing.uncachedInputTokens + existing.cacheReadTokens + existing.cacheWriteTokens
    existing.rawModel ??= event.rawModel
  }
}
