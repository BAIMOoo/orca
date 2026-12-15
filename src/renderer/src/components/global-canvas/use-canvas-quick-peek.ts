import { useCallback, useEffect, useRef, useState } from 'react'
import {
  createCanvasQuickPeekLoader,
  getInitialCanvasQuickPeek,
  type CanvasQuickPeekInput
} from './core/global-canvas-quick-peek-loader'
import type { CanvasQuickPeekState } from './core/global-canvas-types'

export function useCanvasQuickPeek() {
  const [loader] = useState(createCanvasQuickPeekLoader)
  const [quickPeek, setQuickPeek] = useState<CanvasQuickPeekState | null>(null)
  const [peekedRows, setPeekedRows] = useState<ReadonlySet<string>>(() => new Set())
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])

  const open = useCallback(
    (input: CanvasQuickPeekInput, isOnline: boolean) => {
      active.current?.abort()
      const abort = new AbortController()
      active.current = abort
      const readable = isOnline ? input : { ...input, source: null }
      setQuickPeek(getInitialCanvasQuickPeek(readable))
      if (readable.source) {
        void loader.load(readable, abort.signal).then((result) => {
          if (!result || abort.signal.aborted) {
            return
          }
          setQuickPeek(result)
          setPeekedRows((previous) =>
            previous.has(result.rowKey) ? previous : new Set(previous).add(result.rowKey)
          )
        })
      }
    },
    [loader]
  )

  const close = useCallback(() => {
    active.current?.abort()
    active.current = null
    setQuickPeek(null)
  }, [])

  return { quickPeek, peekedRows, open, close }
}
