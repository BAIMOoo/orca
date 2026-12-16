import { watch } from 'node:fs'
import { basename, dirname } from 'node:path'
import { inspectFrontendRoot, isSameFile, readIndexVersion } from './frontend-source'

type UnavailableReason =
  | 'invalid_directory'
  | 'realpath_changed'
  | 'untrusted_location'
  | 'missing_index_html'
type Cancel = () => void
type WatchedDirectory = {
  cancel: Cancel
  root: Extract<Awaited<ReturnType<typeof inspectFrontendRoot>>, { ok: true }>
}

export type CustomFrontendWatchCallbacks = {
  onUpdateDetected(): void
  onAvailabilityChanged(error: UnavailableReason | null): void
}

export type CustomFrontendWatchRuntime = {
  observe(
    directory: string,
    onEvent: (filename: string | null) => void,
    onError: () => void
  ): Cancel
  schedule(callback: () => void | Promise<void>, delayMs: number): Cancel
}

export type CustomFrontendWatcher = {
  dispose(): void
}

const DEBOUNCE_MS = 300

export function scheduleFrontendTimer(
  callback: () => void | Promise<void>,
  delayMs: number
): Cancel {
  const timer = setTimeout(() => void callback(), delayMs)
  timer.unref()
  return () => clearTimeout(timer)
}

export function createFrontendBootTimer(
  schedule: CustomFrontendWatchRuntime['schedule'],
  onTimeout: (epoch: number) => void
) {
  let cancel: Cancel | undefined
  let epoch: number
  function stop(): void {
    cancel?.()
    cancel = undefined
  }
  function arm(nextEpoch: number): void {
    stop()
    epoch = nextEpoch
    const scheduled = schedule(() => {
      if (cancel === scheduled) {
        stop()
        onTimeout(nextEpoch)
      }
    }, 20_000)
    cancel = scheduled
  }
  return {
    arm,
    stop,
    resume: () => {
      if (cancel) {
        arm(epoch)
      }
    }
  }
}

const runtime: CustomFrontendWatchRuntime = {
  observe(directory, onEvent, onError) {
    const watcher = watch(directory, { recursive: false, persistent: false }, (_event, filename) =>
      onEvent(filename)
    )
    watcher.on('error', onError)
    return () => watcher.close()
  },
  schedule: scheduleFrontendTimer
}

function matchesFilename(actual: string | null, expected: string): boolean {
  return (
    actual === null ||
    actual === expected ||
    (process.platform === 'win32' && actual.toLowerCase() === expected.toLowerCase())
  )
}

export function watchCustomFrontend(
  approvedRealRoot: string,
  initialVersion: string,
  callbacks: CustomFrontendWatchCallbacks,
  io: CustomFrontendWatchRuntime = runtime
): CustomFrontendWatcher {
  const parent = dirname(approvedRealRoot)
  const directoryName = basename(approvedRealRoot)
  let disposed = false
  let busy = false
  let refreshPending = false
  let cancelTimer: Cancel | undefined
  let rootWatch: WatchedDirectory | undefined
  let parentWatch: WatchedDirectory | undefined
  let lastVersion = initialVersion
  let lastError: UnavailableReason | null = null

  function schedule(): void {
    if (!disposed && !cancelTimer) {
      cancelTimer = io.schedule(() => {
        cancelTimer = undefined
        return refresh()
      }, DEBOUNCE_MS)
    }
  }

  function observe(
    path: string,
    relevantNames: string[],
    onClose: (cancel: Cancel) => void
  ): Cancel | undefined {
    try {
      const cancel = io.observe(
        path,
        (filename) => {
          if (relevantNames.some((name) => matchesFilename(filename, name))) {
            schedule()
          }
        },
        () => {
          cancel()
          onClose(cancel)
          schedule()
        }
      )
      return cancel
    } catch {
      return undefined
    }
  }

  async function refresh(): Promise<void> {
    if (disposed) {
      return
    }
    if (busy) {
      refreshPending = true
      return
    }
    busy = true
    let retry = false
    try {
      if (parent !== approvedRealRoot) {
        const parentRoot = await inspectFrontendRoot(parent, parent)
        if (disposed) {
          return
        }
        if (
          parentWatch &&
          (!parentRoot.ok || !isSameFile(parentWatch.root.stats, parentRoot.stats))
        ) {
          parentWatch.cancel()
          parentWatch = undefined
        }
        if (parentRoot.ok && !parentWatch) {
          const cancel = observe(parent, [directoryName, basename(parent)], (closed) => {
            if (parentWatch?.cancel === closed) {
              parentWatch = undefined
            }
          })
          if (cancel) {
            parentWatch = { root: parentRoot, cancel }
          }
        }
        retry = !parentWatch
      }

      const root = await inspectFrontendRoot(approvedRealRoot, approvedRealRoot)
      if (disposed) {
        return
      }
      if (rootWatch && (!root.ok || !isSameFile(root.stats, rootWatch.root.stats))) {
        rootWatch.cancel()
        rootWatch = undefined
      }
      if (root.ok && !rootWatch) {
        const cancel = observe(approvedRealRoot, ['index.html', directoryName], (closed) => {
          if (rootWatch?.cancel === closed) {
            rootWatch = undefined
          }
        })
        if (cancel) {
          rootWatch = { root, cancel }
        }
        retry ||= !rootWatch
      }
      retry ||= !root.ok && parent === approvedRealRoot
      const version = root.ok ? await readIndexVersion(approvedRealRoot, root) : null
      if (disposed) {
        return
      }
      const error = root.ok ? (version === null ? 'missing_index_html' : null) : root.errorCode
      if (error !== lastError) {
        lastError = error
        callbacks.onAvailabilityChanged(error)
      }
      if (!disposed && version !== null && version !== lastVersion) {
        lastVersion = version
        callbacks.onUpdateDetected()
      }
    } finally {
      busy = false
      if (refreshPending || retry) {
        refreshPending = false
        schedule()
      }
    }
  }

  schedule()
  return {
    dispose() {
      disposed = true
      cancelTimer?.()
      rootWatch?.cancel()
      parentWatch?.cancel()
    }
  }
}
