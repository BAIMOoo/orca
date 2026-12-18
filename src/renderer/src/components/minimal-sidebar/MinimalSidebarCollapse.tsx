import React, { useEffect, useState } from 'react'
import { FORK_DURATION_EXIT_MS, ForkCollapse } from '@/components/fork-motion'
import {
  readPrefersReducedMotion,
  usePrefersReducedMotion
} from '@/hooks/theme/usePrefersReducedMotion'
import { cn } from '@/lib/class-names'

type CollapseMode = 'static-open' | 'static-closing' | 'animated'

export type MinimalSidebarCollapseProps = {
  open: boolean
  unmountOnExit?: boolean
  className?: string
  children: React.ReactNode
}

/**
 * Renders initially-open sections at full intrinsic height without replaying
 * ForkCollapse's @starting-style 0fr -> 1fr animation on mount or view switch,
 * then hands off to ForkCollapse once the user toggles open/closed state.
 */
export function MinimalSidebarCollapse({
  open,
  unmountOnExit = true,
  className,
  children
}: MinimalSidebarCollapseProps): React.JSX.Element | null {
  const prefersReduced = usePrefersReducedMotion()
  const reduced = prefersReduced || readPrefersReducedMotion()
  const [mode, setMode] = useState<CollapseMode>(() => (open ? 'static-open' : 'animated'))

  if (mode === 'static-open' && !open) {
    setMode(reduced ? 'animated' : 'static-closing')
  } else if (mode === 'static-closing' && open) {
    setMode('static-open')
  } else if (mode === 'static-closing' && reduced) {
    setMode('animated')
  }

  useEffect(() => {
    if (mode !== 'static-closing') {
      return
    }
    const timer = window.setTimeout(() => {
      setMode((current) => (current === 'static-closing' ? 'animated' : current))
    }, FORK_DURATION_EXIT_MS)
    return () => window.clearTimeout(timer)
  }, [mode])

  if (mode === 'animated') {
    return (
      <ForkCollapse open={open} unmountOnExit={unmountOnExit} className={className}>
        {children}
      </ForkCollapse>
    )
  }

  const collapsing = mode === 'static-closing'
  return (
    <div
      className={cn('orca-ms-collapse-static', collapsing && 'is-collapsing', className)}
      data-ms-collapse={collapsing ? 'collapsing' : 'steady'}
      inert={collapsing || undefined}
      aria-hidden={collapsing || undefined}
      onTransitionEnd={(event) => {
        if (
          collapsing &&
          event.target === event.currentTarget &&
          event.propertyName === 'grid-template-rows'
        ) {
          setMode('animated')
        }
      }}
    >
      <div className="orca-ms-collapse-static-inner">{children}</div>
    </div>
  )
}
