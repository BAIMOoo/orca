import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { MinimalSidebarPeekState } from './MinimalSidebarHoverPeek'
import type { MinimalSidebarRow } from './minimal-sidebar-types'

const PEEK_WIDTH_PX = 292
const PEEK_ESTIMATED_HEIGHT_PX = 160
const PEEK_HIDE_DELAY_MS = 150
const PEEK_VIEWPORT_MARGIN_PX = 12

export function clampPeekTop(
  preferredTop: number,
  cardHeight: number,
  viewportHeight: number
): number {
  const maxTop = Math.max(
    PEEK_VIEWPORT_MARGIN_PX,
    viewportHeight - cardHeight - PEEK_VIEWPORT_MARGIN_PX
  )
  return Math.max(PEEK_VIEWPORT_MARGIN_PX, Math.min(preferredTop, maxTop))
}

type StoredPeek = MinimalSidebarPeekState & { readonly contextKey: string }

type PeekStore = {
  readonly subscribe: (listener: () => void) => () => void
  readonly getSnapshot: () => StoredPeek | null
  readonly show: (next: StoredPeek) => void
  readonly hide: () => void
  readonly clearIfStale: (contextKey: string, visibleRowIds: ReadonlySet<string>) => void
}

function createPeekStore(): PeekStore {
  let current: StoredPeek | null = null
  const listeners = new Set<() => void>()
  const emit = (): void => listeners.forEach((listener) => listener())

  return {
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: () => current,
    show: (next) => {
      current = next
      emit()
    },
    hide: () => {
      if (current === null) {
        return
      }
      current = null
      emit()
    },
    clearIfStale: (contextKey, visibleRowIds) => {
      if (
        current !== null &&
        (current.contextKey !== contextKey || !visibleRowIds.has(current.row.id))
      ) {
        current = null
        emit()
      }
    }
  }
}

export function useMinimalSidebarPeek(
  rootRef: React.RefObject<HTMLDivElement | null>,
  options: {
    readonly contextKey: string
    readonly visibleRowIds: ReadonlySet<string>
  }
): {
  readonly peek: MinimalSidebarPeekState | null
  readonly hidePeekImmediate: () => void
  readonly handleHoverStart: (row: MinimalSidebarRow, element: HTMLElement) => void
  readonly handleHoverEnd: () => void
  readonly handlePeekMouseEnter: () => void
  readonly handlePeekMouseLeave: () => void
} {
  const { contextKey, visibleRowIds } = options
  const [store] = useState(createPeekStore)
  const rawPeek = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const peekTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearPeekTimer = useCallback(() => {
    if (peekTimerRef.current !== null) {
      clearTimeout(peekTimerRef.current)
      peekTimerRef.current = null
    }
  }, [])

  const hidePeekImmediate = useCallback(() => {
    clearPeekTimer()
    store.hide()
  }, [clearPeekTimer, store])

  const handleHoverStart = useCallback(
    (row: MinimalSidebarRow, element: HTMLElement) => {
      clearPeekTimer()
      const rowRect = element.getBoundingClientRect()
      const sidebarRight = rootRef.current?.getBoundingClientRect().right ?? rowRect.right
      const left = Math.max(
        8,
        Math.min(sidebarRight + 10, window.innerWidth - PEEK_WIDTH_PX - PEEK_VIEWPORT_MARGIN_PX)
      )
      const top = clampPeekTop(rowRect.top - 8, PEEK_ESTIMATED_HEIGHT_PX, window.innerHeight)
      store.show({ row, top, left, contextKey })
    },
    [clearPeekTimer, contextKey, rootRef, store]
  )

  const handleHoverEnd = useCallback(() => {
    clearPeekTimer()
    peekTimerRef.current = setTimeout(() => {
      peekTimerRef.current = null
      store.hide()
    }, PEEK_HIDE_DELAY_MS)
  }, [clearPeekTimer, store])

  const handlePeekMouseEnter = useCallback(() => {
    clearPeekTimer()
  }, [clearPeekTimer])

  useEffect(() => {
    store.clearIfStale(contextKey, visibleRowIds)
  }, [contextKey, store, visibleRowIds])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        hidePeekImmediate()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('blur', hidePeekImmediate)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('blur', hidePeekImmediate)
      clearPeekTimer()
    }
  }, [clearPeekTimer, hidePeekImmediate])

  const peek =
    rawPeek !== null && rawPeek.contextKey === contextKey && visibleRowIds.has(rawPeek.row.id)
      ? rawPeek
      : null

  return {
    peek,
    hidePeekImmediate,
    handleHoverStart,
    handleHoverEnd,
    handlePeekMouseEnter,
    handlePeekMouseLeave: handleHoverEnd
  }
}
