import type { UsageDashboardProviderId } from '../../../shared/usage-dashboard/types'

const QUIET_MS = 750
const MAX_WAIT_MS = 5000
const PATROL_SWEEP_MS = 15 * 60_000

export class DashboardMaintenance {
  private readonly dirty = new Set<UsageDashboardProviderId>()
  private providers: UsageDashboardProviderId[] = []
  private timer?: ReturnType<typeof setTimeout>
  private patrol?: ReturnType<typeof setTimeout>
  private tail?: ReturnType<typeof setTimeout>
  private readonly tailProviders = new Set<UsageDashboardProviderId>()
  private firstDirtyAt = 0
  private running = false
  private disposed = false
  private nextProvider = 0

  constructor(
    private readonly reconcile: (providers: UsageDashboardProviderId[]) => Promise<unknown>
  ) {}

  maintain(providers: UsageDashboardProviderId[]) {
    this.providers = [...new Set([...this.providers, ...providers])]
    this.schedulePatrol()
  }

  hint(provider: UsageDashboardProviderId, checkTail = true) {
    if (this.disposed) {
      return
    }
    if (!this.dirty.size) {
      this.firstDirtyAt = Date.now()
    }
    this.dirty.add(provider)
    if (checkTail) {
      this.tailProviders.add(provider)
    }
    this.schedule()
  }

  private schedule() {
    if (this.running || this.disposed || !this.dirty.size) {
      return
    }
    clearTimeout(this.timer)
    const delay = Math.max(0, Math.min(QUIET_MS, this.firstDirtyAt + MAX_WAIT_MS - Date.now()))
    this.timer = setTimeout(() => {
      this.timer = undefined
      const providers = [...this.dirty]
      this.dirty.clear()
      this.running = true
      void this.reconcile(providers)
        .catch(() => {})
        .finally(() => {
          this.running = false
          this.schedule()
          this.scheduleTail()
        })
    }, delay)
    this.timer.unref()
  }

  private scheduleTail() {
    if (this.disposed || this.tail || this.dirty.size || !this.tailProviders.size) {
      return
    }
    this.tail = setTimeout(() => {
      this.tail = undefined
      const providers = [...this.tailProviders]
      this.tailProviders.clear()
      for (const provider of providers) {
        this.hint(provider, false)
      }
    }, 1500)
    this.tail.unref()
  }

  private schedulePatrol() {
    if (this.patrol || this.disposed || !this.providers.length) {
      return
    }
    this.patrol = setTimeout(() => {
      this.patrol = undefined
      const provider = this.providers[this.nextProvider++ % this.providers.length]
      if (provider) {
        this.hint(provider, false)
      }
      this.schedulePatrol()
    }, PATROL_SWEEP_MS / this.providers.length)
    this.patrol.unref()
  }

  dispose() {
    this.disposed = true
    clearTimeout(this.timer)
    clearTimeout(this.patrol)
    clearTimeout(this.tail)
    this.tailProviders.clear()
    this.dirty.clear()
    this.providers = []
  }
}
