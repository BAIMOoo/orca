import type { CSSProperties, ReactNode } from 'react'
import { cn } from '@/lib/class-names'
import { FORK_DURATION_ENTER_MS, FORK_DURATION_EXIT_MS } from './motion-tokens'
import { useForkPresence } from './use-fork-presence'
import './fork-motion.css'

export type ForkCollapseProps = {
  open: boolean
  unmountOnExit?: boolean
  durationMs?: number
  className?: string
  id?: string
  children: ReactNode
}

export function ForkCollapse({
  open,
  unmountOnExit = true,
  durationMs,
  className,
  id,
  children
}: ForkCollapseProps) {
  const { present, state, onAnimationEnd } = useForkPresence(
    open,
    durationMs ?? FORK_DURATION_EXIT_MS,
    durationMs ?? FORK_DURATION_ENTER_MS
  )
  if (!present && unmountOnExit) {
    return null
  }
  const style: (CSSProperties & { '--fm-collapse-duration': string }) | undefined =
    durationMs === undefined ? undefined : { '--fm-collapse-duration': `${durationMs}ms` }
  return (
    <div
      id={id}
      className={cn('orca-fm-collapse', className)}
      data-fm-state={state}
      hidden={!present}
      inert={!open}
      aria-hidden={!open}
      style={style}
      onTransitionEnd={(event) => {
        if (event.propertyName === 'grid-template-rows') {
          onAnimationEnd(event)
        }
      }}
    >
      <div className="orca-fm-collapse-inner">{children}</div>
    </div>
  )
}
