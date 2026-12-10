import { useCallback, useEffect, useRef, useState } from 'react'
import type { MinimalSidebarPeekState } from './MinimalSidebarHoverPeek'
import type { MinimalSidebarRow } from './minimal-sidebar-types'

const PEEK_WIDTH_PX = 292
const PEEK_ESTIMATED_HEIGHT_PX = 160
const PEEK_HIDE_DELAY_MS = 85

export function useMinimalSidebarPeek(rootRef: React.RefObject<HTMLDivElement | null>): {
  readonly peek: MinimalSidebarPeekState | null
  readonly hidePeekImmediate: () => void
  readonly handleHoverStart: (row: MinimalSidebarRow, element: HTMLElement) => void
  readonly handleHoverEnd: () => void
} {
  const [peek, setPeek] = useState<MinimalSidebarPeekState | null>(null)
  const peekTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearPeekTimer = useCallback(() => {
    if (peekTimerRef.current !== null) {
      clearTimeout(peekTimerRef.current)
      peekTimerRef.current = null
    }
  }, [])

  const hidePeekImmediate = useCallback(() => {
    clearPeekTimer()
    setPeek(null)
  }, [clearPeekTimer])

  const handleHoverStart = useCallback(
    (row: MinimalSidebarRow, element: HTMLElement) => {
      clearPeekTimer()
      const rowRect = element.getBoundingClientRect()
      const sidebarRight = rootRef.current?.getBoundingClientRect().right ?? rowRect.right
      const left = Math.max(8, Math.min(sidebarRight + 10, window.innerWidth - PEEK_WIDTH_PX - 12))
      const top = Math.max(
        40,
        Math.min(rowRect.top - 8, window.innerHeight - PEEK_ESTIMATED_HEIGHT_PX - 12)
      )
      setPeek({ row, top, left })
    },
    [clearPeekTimer, rootRef]
  )

  const handleHoverEnd = useCallback(() => {
    clearPeekTimer()
    peekTimerRef.current = setTimeout(() => {
      peekTimerRef.current = null
      setPeek(null)
    }, PEEK_HIDE_DELAY_MS)
  }, [clearPeekTimer])

  useEffect(() => {
    return () => {
      clearPeekTimer()
    }
  }, [clearPeekTimer])

  return { peek, hidePeekImmediate, handleHoverStart, handleHoverEnd }
}
