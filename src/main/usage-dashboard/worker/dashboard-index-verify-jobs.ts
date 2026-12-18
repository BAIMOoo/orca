import { randomUUID } from 'node:crypto'
import type {
  UsageDashboardSyncReply,
  UsageDashboardSyncRequest
} from '../../../shared/usage-dashboard/sync-types'
import type { IndexResult } from './dashboard-index-protocol'

type VerifyJob = NonNullable<UsageDashboardSyncReply['job']>

export class DashboardVerifyJobs {
  private readonly jobs = new Map<string, VerifyJob>()

  request(
    request: UsageDashboardSyncRequest,
    verify: (request: UsageDashboardSyncRequest, started: () => void) => Promise<IndexResult>
  ): VerifyJob {
    const id = request.verifyId ?? randomUUID()
    const existing = this.jobs.get(id)
    if (existing) {
      return { ...existing }
    }
    const job: VerifyJob = { id, state: 'queued', retryAfterMs: 1000 }
    if (this.jobs.size >= 64) {
      const settled = [...this.jobs.values()].find(
        (job) => job.state !== 'queued' && job.state !== 'running'
      )
      if (!settled) {
        throw new Error('Usage dashboard verification queue is full')
      }
      this.jobs.delete(settled.id)
    }
    this.jobs.set(id, job)
    void verify({ ...request, verifyId: id }, () => {
      job.state = 'running'
    }).then(
      (result) => {
        job.state = result.blocks.some((block) => block.coverage !== 'complete')
          ? 'partial'
          : 'complete'
        job.retryAfterMs = 0
      },
      () => {
        job.state = 'failed'
        job.retryAfterMs = 0
      }
    )
    return { ...job }
  }
}
