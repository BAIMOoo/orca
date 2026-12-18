import type { HostTimerSlot } from './types'

const FOREGROUND_VALIDATE_DELAY_MS = 25_000

export function isDocumentHidden(): boolean {
  return (
    typeof document !== 'undefined' &&
    (document.hidden === true || document.visibilityState === 'hidden')
  )
}

export class UsageDashboardControllerTimers {
  private readonly hostTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly pausedHostTasks = new Map<string, () => void>()
  private pollTimer: ReturnType<typeof setTimeout> | null = null
  private detachVisibilityListener: (() => void) | null = null

  private slotKey(hostId: string, slot: HostTimerSlot): string {
    return `${hostId}:${slot}`
  }

  scheduleHost(hostId: string, slot: HostTimerSlot, delayMs: number, task: () => void): void {
    const key = this.slotKey(hostId, slot)
    const prev = this.hostTimers.get(key)
    if (prev) {
      clearTimeout(prev)
    }
    this.pausedHostTasks.delete(key)
    const timer = setTimeout(() => {
      if (this.hostTimers.get(key) === timer) {
        this.hostTimers.delete(key)
      }
      if (isDocumentHidden()) {
        this.pausedHostTasks.set(key, task)
        return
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
      this.pausedHostTasks.delete(key)
      return
    }
    const prefix = `${hostId}:`
    for (const [key, timer] of this.hostTimers.entries()) {
      if (key.startsWith(prefix)) {
        clearTimeout(timer)
        this.hostTimers.delete(key)
      }
    }
    for (const key of this.pausedHostTasks.keys()) {
      if (key.startsWith(prefix)) {
        this.pausedHostTasks.delete(key)
      }
    }
  }

  clearAllHostTimers(): void {
    for (const timer of this.hostTimers.values()) {
      clearTimeout(timer)
    }
    this.hostTimers.clear()
    this.pausedHostTasks.clear()
  }

  resumePausedHostTasks(): void {
    if (isDocumentHidden() || this.pausedHostTasks.size === 0) {
      return
    }
    const pending = [...this.pausedHostTasks.values()]
    this.pausedHostTasks.clear()
    for (const task of pending) {
      task()
    }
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
      if (!isDocumentHidden()) {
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

  attachModalSession(isPollingActive: () => boolean, onBackgroundTick: () => void): void {
    this.attachVisibilityListener(() => {
      if (isPollingActive()) {
        onBackgroundTick()
        this.scheduleForegroundPoll(isPollingActive, onBackgroundTick)
      }
    })
    this.scheduleForegroundPoll(isPollingActive, onBackgroundTick)
  }

  attachVisibilityListener(onVisible: () => void): void {
    if (this.detachVisibilityListener || typeof document === 'undefined') {
      return
    }
    const listener = (): void => {
      if (!isDocumentHidden()) {
        this.resumePausedHostTasks()
        onVisible()
      }
    }
    document.addEventListener('visibilitychange', listener)
    this.detachVisibilityListener = () => {
      document.removeEventListener('visibilitychange', listener)
      this.detachVisibilityListener = null
    }
  }

  clearAll(): void {
    this.detachVisibilityListener?.()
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
