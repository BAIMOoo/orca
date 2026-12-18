import { useEffect, useState } from 'react'
import {
  readPrefersReducedMotion,
  usePrefersReducedMotion
} from '@/hooks/theme/usePrefersReducedMotion'
import { FORK_DURATION_ENTER_MS, FORK_DURATION_EXIT_MS } from './motion-tokens'

export type ForkPresenceState = 'entering' | 'open' | 'exiting'

type Phase = {
  open: boolean
  state: ForkPresenceState
  present: boolean
}

type EndEvent = { target: EventTarget; currentTarget: EventTarget }

export function useForkPresence(
  open: boolean,
  exitMs = FORK_DURATION_EXIT_MS,
  enterMs = FORK_DURATION_ENTER_MS
) {
  const prefersReducedMotion = usePrefersReducedMotion()
  const reduced = prefersReducedMotion || readPrefersReducedMotion()
  const [phase, setPhase] = useState<Phase>(() => ({
    open,
    state: open ? 'entering' : 'exiting',
    present: open
  }))

  if (phase.open !== open) {
    setPhase({ open, state: open ? 'entering' : 'exiting', present: open || !reduced })
  } else if (reduced && (phase.present !== open || (open && phase.state !== 'open'))) {
    setPhase({ open, state: open ? 'open' : 'exiting', present: open })
  }

  function onAnimationEnd(event?: EndEvent) {
    if (event && event.target !== event.currentTarget) {
      return
    }
    setPhase((current) =>
      current === phase
        ? { open: phase.open, state: phase.open ? 'open' : 'exiting', present: phase.open }
        : current
    )
  }

  useEffect(() => {
    if (reduced || !phase.present || phase.state === 'open') {
      return
    }
    const timer = window.setTimeout(
      () => {
        setPhase((current) =>
          current === phase
            ? { open: phase.open, state: phase.open ? 'open' : 'exiting', present: phase.open }
            : current
        )
      },
      phase.open ? enterMs : exitMs
    )
    return () => window.clearTimeout(timer)
  }, [phase, reduced, enterMs, exitMs])

  return {
    present: reduced ? open : phase.present,
    state: reduced && open ? 'open' : phase.state,
    onAnimationEnd
  }
}
