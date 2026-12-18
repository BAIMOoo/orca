import type { HostTimerSlot } from './types'

const FOREGROUND_VALIDATE_DELAY_MS = 25_000

export class UsageDashboardControllerTimers {
  private readonly hostTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private pollTimer: ReturnType<typeof setTimeout> | null = null

  private slotKey(hostId: string, slot: HostTimerSlot): string {
    return `${hostId}:${slot}`
  }

  scheduleHost(hostId: string, slot: HostTimerSlot, delayMs: number, task: () => void): void {
    const key = this.slotKey(hostId, slot)
    const prev = this.hostTimers.get(key)
    if (prev) {
      clearTimeout(prev)
    }
    const timer = setTimeout(() => {
      if (this.hostTimers.get(key) === timer) {
        this.hostTimers.delete(key)
      }
      task()
    }, delayMs)
    this.hostTimers.set(key, timer)
  }

  clearHost(hostId: string, slot?: HostTimerSlot): void {
    if (slot) {
      const key = this.slotKey(hostId, slot)
      const prev = this.hostTimers.get(key)
      if (prev) {
        clearTimeout(prev)
        this.hostTimers.delete(key)
      }
      return
    }
    const prefix = `${hostId}:`
    for (const [key, timer] of this.hostTimers.entries()) {
      if (key.startsWith(prefix)) {
        clearTimeout(timer)
        this.hostTimers.delete(key)
      }
    }
  }

  clearAllHostTimers(): void {
    for (const timer of this.hostTimers.values()) {
      clearTimeout(timer)
    }
    this.hostTimers.clear()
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

  pauseForegroundPoll(): void {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer)
      this.pollTimer = null
    }
  }

  clearAll(): void {
    this.pauseForegroundPoll()
    this.clearAllHostTimers()
  }
}

export class ControllerVersionNotifier {
  private readonly listeners = new Set<() => void>()
  private version = 0
  private batchDepth = 0
  private pending = false

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getVersion = (): number => this.version

  bump(onBump: () => void): void {
    this.version += 1
    onBump()
    if (this.batchDepth > 0) {
      this.pending = true
      return
    }
    this.listeners.forEach((listener) => listener())
  }

  runBatched(fn: () => void): void {
    this.batchDepth += 1
    try {
      fn()
    } finally {
      this.batchDepth -= 1
      if (this.batchDepth === 0 && this.pending) {
        this.pending = false
        this.listeners.forEach((listener) => listener())
      }
    }
  }

  clear(): void {
    this.listeners.clear()
  }
}
