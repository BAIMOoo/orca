const FOREGROUND_VALIDATE_DELAY_MS = 25_000

export class UsageDashboardControllerTimers {
  private readonly hostTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private pollTimer: ReturnType<typeof setTimeout> | null = null

  getHostTimerMap(): Map<string, ReturnType<typeof setTimeout>> {
    return this.hostTimers
  }

  scheduleHost(hostId: string, delayMs: number, task: () => void): void {
    const prev = this.hostTimers.get(hostId)
    if (prev) {
      clearTimeout(prev)
    }
    const timer = setTimeout(() => {
      this.hostTimers.delete(hostId)
      task()
    }, delayMs)
    this.hostTimers.set(hostId, timer)
  }

  scheduleForegroundPoll(isActive: () => boolean, onTick: () => void): void {
    if (this.pollTimer || !isActive()) {
      return
    }
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null
      if (!isActive()) {
        return
      }
      const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden'
      if (!hidden) {
        onTick()
      }
      this.scheduleForegroundPoll(isActive, onTick)
    }, FOREGROUND_VALIDATE_DELAY_MS)
  }

  clearAll(): void {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer)
      this.pollTimer = null
    }
    for (const timer of this.hostTimers.values()) {
      clearTimeout(timer)
    }
    this.hostTimers.clear()
  }
}
