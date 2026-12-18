import { randomUUID } from 'node:crypto'
import { USAGE_DASHBOARD_PROVIDERS } from '../../../shared/usage-dashboard/constants'
import { projectReportBlocksToQueryResponse } from '../../../shared/usage-dashboard/sync-query-response'
import { usageDashboardSyncRequestSchema } from '../../../shared/usage-dashboard/sync-protocol'
import type {
  UsageDashboardSyncReply,
  UsageDashboardSyncRequest
} from '../../../shared/usage-dashboard/sync-types'
import type {
  UsageDashboardProviderId,
  UsageDashboardQueryRequest
} from '../../../shared/usage-dashboard/types'
import type { UsageStoreHost } from '../../usage/usage-store-host'
import { DashboardIndexWorkerClient } from './dashboard-index-worker-client'
import type { IndexCommand, IndexOptions } from './dashboard-index-protocol'
import { DashboardVerifyJobs } from './dashboard-index-verify-jobs'
import { DashboardIndexRoots } from './dashboard-index-roots'
import { DashboardDirectoryWatchers } from '../maintenance/dashboard-directory-watchers'
import { DashboardMaintenance } from '../maintenance/dashboard-maintenance'
import { buildSyncReply } from '../maintenance/build-sync-reply'
import { DashboardSyncPages } from '../maintenance/dashboard-sync-pages'
import { publicationNeedsProjection } from '../maintenance/publication-boundary'

export class DashboardIndexService {
  private readonly client: DashboardIndexWorkerClient
  private readonly roots: DashboardIndexRoots
  private pending: Promise<unknown> = Promise.resolve()
  private readonly maintenance: DashboardMaintenance
  private readonly watchers: DashboardDirectoryWatchers
  private readonly pages: DashboardSyncPages
  private rollover?: Promise<unknown>
  private readonly verifyJobs = new DashboardVerifyJobs()
  private disposed = false
  private scopeRevision = 0
  private grantsInFlight = 0
  private granting?: Promise<void>

  constructor(
    private readonly host: UsageStoreHost,
    home: string,
    environment: NodeJS.ProcessEnv,
    workerPath?: string,
    pages = new DashboardSyncPages()
  ) {
    this.pages = pages
    this.watchers = new DashboardDirectoryWatchers((provider) => this.maintenance.hint(provider))
    this.client = new DashboardIndexWorkerClient(
      host.userDataPath,
      workerPath,
      (provider, paths) => {
        void this.watchers.update(provider, paths)
      }
    )
    this.roots = new DashboardIndexRoots(host, home, environment)
    this.maintenance = new DashboardMaintenance((providers) =>
      this.reconcile(providers, 'dirty-hint')
    )
    void this.client.start().catch(() => {})
    host.signal.addEventListener('abort', this.onAbort, { once: true })
  }

  private onAbort = () => {
    void this.dispose()
  }

  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const result = this.pending.then(() => {
      this.host.signal.throwIfAborted()
      if (this.disposed) {
        throw new Error('Usage dashboard service disposed')
      }
      return work()
    })
    this.pending = result.catch(() => {})
    return result
  }

  private async options(
    providers: UsageDashboardProviderId[],
    nowMs: number,
    admit?: boolean,
    scopeRevision = this.scopeRevision
  ): Promise<IndexOptions> {
    await this.client.start()
    this.maintenance.maintain(providers)
    const allScopeAdmitted =
      admit ?? (this.client.allScopeAdmitted && this.client.persistedAdmission)
    const roots = await this.roots.collect(
      providers,
      allScopeAdmitted !== this.client.persistedAdmission,
      this.getLatestPublication()
    )
    if (scopeRevision !== this.scopeRevision) {
      throw new Error('Usage dashboard scope changed')
    }
    return { ...roots, allScopeAdmitted, nowMs, providers }
  }

  private requestWithAdmission(
    scopeRevision: number,
    command: Exclude<IndexCommand, { operation: 'shutdown' | 'revokeAll' | 'rollover' }>
  ) {
    if (scopeRevision !== this.scopeRevision) {
      throw new Error('Usage dashboard scope changed')
    }
    if (!command.allScopeAdmitted) {
      return this.client.request(command)
    }
    // Accept publication during an explicit grant; retain admission only after worker confirmation.
    this.grantsInFlight++
    this.client.setAdmission(true)
    return this.client.request(command).finally(() => {
      if (scopeRevision === this.scopeRevision) {
        this.grantsInFlight--
        if (!this.grantsInFlight && !this.client.persistedAdmission) {
          this.client.setAdmission(false)
        }
      }
    })
  }
  query(request: UsageDashboardQueryRequest, nowMs: number) {
    const scopeRevision = this.scopeRevision
    return this.serialize(async () => {
      const providers =
        request.provider && request.provider !== 'all'
          ? [request.provider]
          : [...USAGE_DASHBOARD_PROVIDERS]
      const options = await this.options(
        providers,
        nowMs,
        request.scope === 'all' ? true : undefined,
        scopeRevision
      )
      const result = await this.requestWithAdmission(scopeRevision, {
        ...options,
        operation: 'projectAt',
        scopes: [request.scope],
        forceRefresh: request.forceRefresh ?? false
      })
      return projectReportBlocksToQueryResponse(result.blocks, {
        range: request.range,
        scope: request.scope,
        providerFilter: request.provider,
        nowMs,
        asOfMs: Date.now()
      })
    })
  }
  getLatestPublication() {
    return this.client.getLatestPublication()
  }
  reconcile(
    providers: UsageDashboardProviderId[] = [...USAGE_DASHBOARD_PROVIDERS],
    reason = 'validate'
  ) {
    return this.serialize(async () =>
      this.client.request({
        ...(await this.options(providers, Date.now())),
        operation: 'reconcile',
        reason
      })
    )
  }
  notifyDirtyHint(hint: {
    provider: UsageDashboardProviderId
    reason: string
    pathHint?: string
  }): void {
    this.maintenance.hint(hint.provider)
  }
  private scheduleRollover() {
    this.rollover ??= this.client
      .request({ operation: 'rollover' })
      .catch(() => {})
      .finally(() => {
        this.rollover = undefined
      })
  }
  setAllScopeAdmitted(admitted: boolean): Promise<void> {
    if (!admitted) {
      this.pages.clear()
      this.watchers.clear()
      this.scopeRevision++
      this.grantsInFlight = 0
      this.granting = undefined
      this.client.setAdmission(false)
      return this.client.request({ operation: 'revokeAll' }).then(() => {})
    }
    if (this.granting) {
      return this.granting
    }
    const scopeRevision = this.scopeRevision
    const granting = this.serialize(async () => {
      await this.requestWithAdmission(scopeRevision, {
        ...(await this.options([...USAGE_DASHBOARD_PROVIDERS], Date.now(), true, scopeRevision)),
        operation: 'setAllScopeAdmitted'
      })
    }).finally(() => {
      if (this.granting === granting) {
        this.granting = undefined
      }
    })
    return (this.granting = granting)
  }
  async verify(request: UsageDashboardSyncRequest, started?: () => void) {
    const scopeRevision = this.scopeRevision
    this.host.signal.throwIfAborted()
    const providers =
      request.providers === 'all' ? [...USAGE_DASHBOARD_PROVIDERS] : request.providers
    const options = await this.options(
      providers,
      request.targetCutMs ?? Date.now(),
      request.scopes.includes('all') ? true : undefined,
      scopeRevision
    )
    started?.()
    return this.requestWithAdmission(scopeRevision, {
      ...options,
      operation: 'verify',
      scopes: request.scopes,
      verifyId: request.verifyId ?? randomUUID()
    })
  }
  async sync(raw: UsageDashboardSyncRequest, caller: string): Promise<UsageDashboardSyncReply> {
    let request = usageDashboardSyncRequestSchema.parse(raw)
    await this.client.whenReady().catch(() => {})
    if (this.disposed) {
      throw new Error('Usage dashboard service disposed')
    }
    const snapshot = this.getLatestPublication()
    const reset = Boolean(request.pageToken)
    if (request.pageToken) {
      const page = this.pages.read(request, caller, snapshot?.publication.epoch)
      if (page) {
        return page
      }
      request = { ...request, known: undefined, pageToken: undefined, action: 'read' }
    }
    const providers =
      request.providers === 'all' ? [...USAGE_DASHBOARD_PROVIDERS] : request.providers
    this.maintenance.maintain(providers)
    if (
      request.action !== 'verify' &&
      snapshot &&
      publicationNeedsProjection(snapshot, Date.now(), this.client.nextFutureMs)
    ) {
      this.scheduleRollover()
    }
    const manifest = (snapshot?.publication.manifest ?? []).filter(
      (entry) => request.scopes.includes(entry.scope) && providers.includes(entry.provider)
    )
    const missingProviders = providers.filter(
      (provider) =>
        manifest.filter((entry) => entry.provider === provider && entry.coverage !== 'building')
          .length < request.scopes.length
    )
    let job: UsageDashboardSyncReply['job']
    if (request.action === 'verify') {
      job = this.verifyJobs.request(request, (verifyRequest, started) =>
        this.verify(verifyRequest, started)
      )
    }
    if (job?.state !== 'queued' && job?.state !== 'running') {
      if (request.scopes.includes('all') && !this.client.allScopeAdmitted) {
        void this.setAllScopeAdmitted(true).catch(() => {})
      } else {
        for (const provider of request.action === 'validate' ? providers : missingProviders) {
          this.notifyDirtyHint({ provider, reason: 'sync' })
        }
      }
    }
    return this.pages.split(
      request,
      caller,
      buildSyncReply(
        request,
        snapshot,
        manifest,
        providers,
        missingProviders,
        reset,
        this.client.allScopeAdmitted,
        this.client.state === 'unavailable',
        job
      ),
      reset
    )
  }
  async dispose() {
    this.disposed = true
    this.watchers.dispose()
    this.maintenance.dispose()
    this.pages.clear()
    this.host.signal.removeEventListener('abort', this.onAbort)
    await this.client.dispose()
  }
}
