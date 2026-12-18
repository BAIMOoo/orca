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
import type { IndexOptions } from './dashboard-index-protocol'
import { DashboardVerifyJobs } from './dashboard-index-verify-jobs'
import { DashboardIndexRoots } from './dashboard-index-roots'

export class DashboardIndexService {
  private readonly client: DashboardIndexWorkerClient
  private readonly roots: DashboardIndexRoots
  private pending: Promise<unknown> = Promise.resolve()
  private dirtyProviders = new Set<UsageDashboardProviderId>()
  private dirtyScheduled = false
  private readonly verifyJobs = new DashboardVerifyJobs()
  private disposed = false
  private scopeRevision = 0

  constructor(
    private readonly host: UsageStoreHost,
    home: string,
    environment: NodeJS.ProcessEnv,
    workerPath?: string
  ) {
    this.client = new DashboardIndexWorkerClient(host.userDataPath, workerPath)
    this.roots = new DashboardIndexRoots(host, home, environment)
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
    const allScopeAdmitted = admit ?? this.client.allScopeAdmitted
    const roots = await this.roots.collect(
      providers,
      allScopeAdmitted !== this.client.persistedAdmission,
      this.getLatestPublication()
    )
    if (scopeRevision !== this.scopeRevision) {
      throw new Error('Usage dashboard scope changed')
    }
    if (admit !== undefined) {
      this.client.setAdmission(admit)
    }
    return {
      ...roots,
      allScopeAdmitted,
      nowMs,
      providers
    }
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
      const result = await this.client.request({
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
    if (this.disposed) {
      return
    }
    this.dirtyProviders.add(hint.provider)
    if (this.dirtyScheduled) {
      return
    }
    this.dirtyScheduled = true
    queueMicrotask(() => {
      const providers = [...this.dirtyProviders]
      this.dirtyProviders.clear()
      void this.reconcile(providers, 'dirty-hint')
        .catch(() => {})
        .finally(() => {
          this.dirtyScheduled = false
          const next = this.dirtyProviders.values().next().value
          if (next) {
            this.notifyDirtyHint({ provider: next, reason: 'dirty-hint' })
          }
        })
    })
  }

  setAllScopeAdmitted(admitted: boolean): Promise<void> {
    if (!admitted) {
      this.scopeRevision++
      this.client.setAdmission(false)
      return this.client.request({ operation: 'revokeAll' }).then(() => {})
    }
    const scopeRevision = this.scopeRevision
    return this.serialize(async () => {
      const options = await this.options(
        [...USAGE_DASHBOARD_PROVIDERS],
        Date.now(),
        admitted,
        scopeRevision
      )
      await this.client.request({ ...options, operation: 'setAllScopeAdmitted' })
    })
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
    return this.client.request({
      ...options,
      operation: 'verify',
      scopes: request.scopes,
      verifyId: request.verifyId ?? randomUUID()
    })
  }

  async sync(raw: UsageDashboardSyncRequest): Promise<UsageDashboardSyncReply> {
    const request = usageDashboardSyncRequestSchema.parse(raw)
    const providers =
      request.providers === 'all' ? [...USAGE_DASHBOARD_PROVIDERS] : request.providers
    let job: UsageDashboardSyncReply['job']
    if (request.action === 'verify') {
      job = this.verifyJobs.request(request, (verifyRequest, started) =>
        this.verify(verifyRequest, started)
      )
    } else if (request.scopes.includes('all') && !this.client.allScopeAdmitted) {
      void this.setAllScopeAdmitted(true).catch(() => {})
    } else if (
      request.action === 'validate' ||
      !this.getLatestPublication() ||
      this.getLatestPublication()?.publication.manifest.some(
        (entry) =>
          request.scopes.includes(entry.scope) &&
          providers.includes(entry.provider) &&
          entry.coverage === 'building'
      )
    ) {
      for (const provider of providers) {
        this.notifyDirtyHint({ provider, reason: 'sync' })
      }
    }
    const snapshot = this.getLatestPublication()
    const now = request.targetCutMs ?? Date.now()
    const publication = snapshot?.publication ?? {
      epoch: 'building',
      revision: 0,
      asOfMs: now,
      indexedAtMs: 0,
      lastReconciledMs: 0,
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      calendarVersion: 1,
      pricingVersion: 1,
      attributionVersion: 1,
      manifest: []
    }
    const manifest = publication.manifest.filter(
      (entry) => request.scopes.includes(entry.scope) && providers.includes(entry.provider)
    )
    const known = request.known?.epoch === publication.epoch ? request.known : undefined
    const matches = (
      a: { scope: string; provider: string },
      b: { scope: string; provider: string }
    ) => a.scope === b.scope && a.provider === b.provider
    const replace = (snapshot?.blocks ?? []).filter(
      (block) =>
        manifest.some((entry) => matches(block, entry)) &&
        !known?.blocks.some((entry) => matches(entry, block) && entry.version === block.version)
    )
    const remove = (request.known?.blocks ?? [])
      .filter(
        (key) =>
          (key.scope === 'all' && !this.client.allScopeAdmitted) ||
          (snapshot &&
            request.scopes.includes(key.scope) &&
            providers.includes(key.provider) &&
            !manifest.some((entry) => matches(entry, key)))
      )
      .map(({ scope, provider }) => ({ scope, provider }))
    const incomplete =
      manifest.length < request.scopes.length * providers.length ||
      manifest.some((entry) => entry.coverage === 'building')
    return {
      ...publication,
      manifest,
      schema: 2,
      state: incomplete
        ? !snapshot && this.client.state === 'unavailable'
          ? 'partial'
          : 'building'
        : manifest.some((entry) => entry.coverage !== 'complete')
          ? 'partial'
          : !known
            ? 'reset'
            : replace.length || remove.length
              ? 'patch'
              : 'unchanged',
      replace,
      remove,
      job
    }
  }

  async dispose() {
    this.disposed = true
    this.host.signal.removeEventListener('abort', this.onAbort)
    await this.client.dispose()
  }
}
