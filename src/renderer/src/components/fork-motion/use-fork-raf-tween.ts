import { useCallback, useLayoutEffect, useRef } from 'react'
import { cubicBezier } from 'motion/react'
import { readPrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { FORK_DURATION_ENTER_MS, FORK_EASE_OUT } from './motion-tokens'

const easeOut = cubicBezier(...FORK_EASE_OUT)
type RafRun = { frame: number | null }

export type ForkRafTweenOptions = {
  from: number
  to: number
  durationMs?: number
  onUpdate: (value: number) => void
  onComplete?: () => void
  ease?: (progress: number) => number
}

export function useForkRafTween() {
  const active = useRef<RafRun | null>(null)

  const cancel = useCallback(() => {
    const frame = active.current?.frame
    active.current = null
    if (frame != null) {
      cancelAnimationFrame(frame)
    }
  }, [])

  useLayoutEffect(() => cancel, [cancel])

  const start = useCallback(
    ({
      from,
      to,
      durationMs = FORK_DURATION_ENTER_MS,
      onUpdate,
      onComplete,
      ease = easeOut
    }: ForkRafTweenOptions) => {
      cancel()
      if (readPrefersReducedMotion() || durationMs <= 0 || from === to) {
        onUpdate(to)
        onComplete?.()
        return
      }

      const run: RafRun = { frame: null }
      active.current = run
      const startedAt = performance.now()

      function tick(now: number) {
        if (active.current !== run) {
          return
        }
        const progress = readPrefersReducedMotion()
          ? 1
          : Math.min(1, Math.max(0, (now - startedAt) / durationMs))
        onUpdate(progress === 1 ? to : from + (to - from) * ease(progress))
        if (active.current !== run) {
          return
        }
        if (progress === 1) {
          active.current = null
          onComplete?.()
        } else {
          run.frame = requestAnimationFrame(tick)
        }
      }

      run.frame = requestAnimationFrame(tick)
    },
    [cancel]
  )

  return { start, cancel }
}
