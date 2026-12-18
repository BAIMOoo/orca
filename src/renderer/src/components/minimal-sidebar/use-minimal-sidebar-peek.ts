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
type PeekSnapshot = { readonly peek: StoredPeek | null; readonly dismissImmediate: boolean }

type PeekStore = {
  readonly subscribe: (listener: () => void) => () => void
  readonly getSnapshot: () => PeekSnapshot
  readonly show: (next: StoredPeek) => void
  readonly hide: (immediate?: boolean) => void
  readonly clearIfStale: (contextKey: string, visibleRowIds: ReadonlySet<string>) => void
}

function createPeekStore(): PeekStore {
  let current: PeekSnapshot = { peek: null, dismissImmediate: false }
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
      current = { peek: next, dismissImmediate: false }
      emit()
    },
    hide: (immediate = false) => {
      if (current.peek === null && current.dismissImmediate === immediate) {
        return
      }
      current = { peek: null, dismissImmediate: immediate }
      emit()
    },
    clearIfStale: (contextKey, visibleRowIds) => {
      const active = current.peek
      if (
        active !== null &&
        (active.contextKey !== contextKey || !visibleRowIds.has(active.row.id))
      ) {
        current = { peek: null, dismissImmediate: true }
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
  readonly dismissImmediate: boolean
  readonly hidePeekImmediate: () => void
  readonly handleHoverStart: (row: MinimalSidebarRow, element: HTMLElement) => void
  readonly handleHoverEnd: () => void
  readonly handleTogglePinnedPeek: (
    row: MinimalSidebarRow,
    element: HTMLElement,
    triggerElement?: HTMLElement | null
  ) => void
  readonly handlePeekMouseEnter: () => void
  readonly handlePeekMouseLeave: () => void
  readonly handlePeekFocusIn: () => void
  readonly handlePeekFocusOut: (event: React.FocusEvent<HTMLDivElement>) => void
} {
  const { contextKey, visibleRowIds } = options
  const [store] = useState(createPeekStore)
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const rawPeek = snapshot.peek
  const peekTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const triggerRef = useRef<HTMLElement | null>(null)

  const clearPeekTimer = useCallback(() => {
    if (peekTimerRef.current !== null) {
      clearTimeout(peekTimerRef.current)
      peekTimerRef.current = null
    }
  }, [])

  const dismissPeek = useCallback(
    (restoreFocus: boolean, immediate = false) => {
      clearPeekTimer()
      const trigger = triggerRef.current
      triggerRef.current = null
      store.hide(immediate)
      if (restoreFocus && trigger && trigger.isConnected) {
        trigger.focus()
      }
    },
    [clearPeekTimer, store]
  )

  const hidePeekImmediate = useCallback(() => {
    dismissPeek(false, true)
  }, [dismissPeek])

  const computeCoords = useCallback(
    (element: HTMLElement): { readonly top: number; readonly left: number } => {
      const rowRect = element.getBoundingClientRect()
      const sidebarRight = rootRef.current?.getBoundingClientRect().right ?? rowRect.right
      const left = Math.max(
        8,
        Math.min(sidebarRight + 10, window.innerWidth - PEEK_WIDTH_PX - PEEK_VIEWPORT_MARGIN_PX)
      )
      const top = clampPeekTop(rowRect.top - 8, PEEK_ESTIMATED_HEIGHT_PX, window.innerHeight)
      return { top, left }
    },
    [rootRef]
  )

  const handleHoverStart = useCallback(
    (row: MinimalSidebarRow, element: HTMLElement) => {
      if (store.getSnapshot().peek?.pinned) {
        return
      }
      clearPeekTimer()
      const { top, left } = computeCoords(element)
      store.show({ row, top, left, pinned: false, contextKey })
    },
    [clearPeekTimer, computeCoords, contextKey, store]
  )

  const handleHoverEnd = useCallback(() => {
    if (store.getSnapshot().peek?.pinned) {
      return
    }
    clearPeekTimer()
    peekTimerRef.current = setTimeout(() => {
      peekTimerRef.current = null
      if (!store.getSnapshot().peek?.pinned) {
        store.hide(false)
      }
    }, PEEK_HIDE_DELAY_MS)
  }, [clearPeekTimer, store])

  const handleTogglePinnedPeek = useCallback(
    (row: MinimalSidebarRow, element: HTMLElement, triggerElement?: HTMLElement | null) => {
      const current = store.getSnapshot().peek
      if (current?.pinned && current.row.id === row.id) {
        dismissPeek(true, false)
        return
      }
      clearPeekTimer()
      triggerRef.current = triggerElement ?? null
      const { top, left } = computeCoords(element)
      store.show({ row, top, left, pinned: true, contextKey })
    },
    [clearPeekTimer, computeCoords, contextKey, dismissPeek, store]
  )

  const handlePeekMouseEnter = useCallback(() => {
    clearPeekTimer()
  }, [clearPeekTimer])

  const handlePeekFocusIn = useCallback(() => {
    clearPeekTimer()
  }, [clearPeekTimer])

  const handlePeekFocusOut = useCallback(
    (event: React.FocusEvent<HTMLDivElement>) => {
      const next = event.relatedTarget
      if (next instanceof Node && event.currentTarget.contains(next)) {
        return
      }
      if (store.getSnapshot().peek?.pinned) {
        dismissPeek(false, false)
      } else {
        handleHoverEnd()
      }
    },
    [dismissPeek, handleHoverEnd, store]
  )

  useEffect(() => {
    store.clearIfStale(contextKey, visibleRowIds)
  }, [contextKey, store, visibleRowIds])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        const wasPinned = Boolean(store.getSnapshot().peek?.pinned)
        dismissPeek(wasPinned, false)
      }
    }
    const handlePointerDown = (event: MouseEvent): void => {
      const current = store.getSnapshot().peek
      if (!current?.pinned) {
        return
      }
      const target = event.target
      if (
        target instanceof Element &&
        (target.closest('.orca-ms-peek') || target.closest('[data-attributed-items]'))
      ) {
        return
      }
      dismissPeek(false, false)
    }
    const handleWindowBlur = (): void => {
      dismissPeek(false, true)
    }
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('mousedown', handlePointerDown)
    window.addEventListener('blur', handleWindowBlur)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('mousedown', handlePointerDown)
      window.removeEventListener('blur', handleWindowBlur)
      clearPeekTimer()
    }
  }, [clearPeekTimer, dismissPeek, store])

  const peek =
    rawPeek !== null && rawPeek.contextKey === contextKey && visibleRowIds.has(rawPeek.row.id)
      ? rawPeek
      : null
  const dismissImmediate = snapshot.dismissImmediate || (rawPeek !== null && peek === null)

  return {
    peek,
    dismissImmediate,
    hidePeekImmediate,
    handleHoverStart,
    handleHoverEnd,
    handleTogglePinnedPeek,
    handlePeekMouseEnter,
    handlePeekMouseLeave: handleHoverEnd,
    handlePeekFocusIn,
    handlePeekFocusOut
  }
}
