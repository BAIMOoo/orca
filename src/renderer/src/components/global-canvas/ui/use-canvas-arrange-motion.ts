import { useEffect, useRef, useState } from 'react'
import { FORK_DURATION_ENTER_MS } from '@/components/fork-motion/motion-tokens'
import { readPrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import type { GlobalCanvasGroupingMode } from './global-canvas-ui-types'

export function useCanvasArrangeMotion({
  onArrange,
  onUndoArrange,
  onChangeGroupingMode,
  groupingMode,
  blocked
}: {
  onArrange: () => void
  onUndoArrange: () => void
  onChangeGroupingMode: (mode: GlobalCanvasGroupingMode) => void
  groupingMode: GlobalCanvasGroupingMode
  blocked: boolean
}) {
  const [active, setActive] = useState(false)
  const timer = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (timer.current !== null) {
        window.clearTimeout(timer.current)
      }
    },
    []
  )
  const cancel = () => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
    }
    timer.current = null
    setActive(false)
  }
  const start = () => {
    cancel()
    if (blocked || readPrefersReducedMotion()) {
      return
    }
    setActive(true)
    timer.current = window.setTimeout(cancel, FORK_DURATION_ENTER_MS)
  }
  return {
    active,
    cancel,
    arrange: () => {
      start()
      onArrange()
    },
    undo: () => {
      start()
      onUndoArrange()
    },
    changeGrouping: (mode: GlobalCanvasGroupingMode) => {
      if (mode !== groupingMode) {
        start()
      }
      onChangeGroupingMode(mode)
    }
  }
}
