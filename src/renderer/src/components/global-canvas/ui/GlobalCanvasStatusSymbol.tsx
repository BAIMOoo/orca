import React from 'react'
import { Check } from 'lucide-react'
import type { Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { CanvasSessionVisualState } from './global-canvas-ui-types'

export function visualStateClassName(state: CanvasSessionVisualState): string {
  switch (state) {
    case 'needs_you':
      return 'is-needs-you'
    case 'failed':
      return 'is-failed'
    case 'working':
      return 'is-working'
    case 'done_unread':
      return 'is-done-unread'
    case 'settled':
      return 'is-settled'
    case 'idle':
      return 'is-idle'
  }
}

export function visualStateLabel(state: CanvasSessionVisualState, t: Translate): string {
  switch (state) {
    case 'needs_you':
      return t('globalCanvas.stateNeedsYou', 'Needs you')
    case 'failed':
      return t('globalCanvas.stateFailed', 'Failed')
    case 'working':
      return t('globalCanvas.stateWorking', 'Working')
    case 'done_unread':
      return t('globalCanvas.stateDoneUnread', 'Done · unread')
    case 'settled':
      return t('globalCanvas.stateSettled', 'Settled')
    case 'idle':
      return t('globalCanvas.stateIdle', 'Idle')
  }
}

export const GlobalCanvasStatusSymbol = React.memo(function GlobalCanvasStatusSymbol({
  state,
  className
}: {
  state: CanvasSessionVisualState
  className?: string
}): React.JSX.Element {
  const isSettled = state === 'settled'
  return (
    <span
      aria-hidden="true"
      className={cn('orca-gc-dot', visualStateClassName(state), className)}
      data-canvas-state={state}
      data-settled-symbol={isSettled ? 'check' : undefined}
    >
      {isSettled ? <Check className="orca-gc-settled-check" aria-hidden="true" /> : null}
    </span>
  )
})
