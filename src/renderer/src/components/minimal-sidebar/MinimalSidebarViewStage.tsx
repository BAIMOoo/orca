import React, { useState } from 'react'
import {
  FloatingActionCapsule,
  ForkMotionProvider,
  useForkPresence
} from '@/components/fork-motion'
import {
  readPrefersReducedMotion,
  usePrefersReducedMotion
} from '@/hooks/theme/usePrefersReducedMotion'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { MinimalSidebarView } from './minimal-sidebar-types'

export type MinimalSidebarViewStageProps = {
  activeView: MinimalSidebarView
  isScrolled: boolean
  query: string
  onQueryChange: (value: string) => void
  onScrollToTop: () => void
  children: React.ReactNode
}

export function MinimalSidebarViewStage({
  activeView,
  isScrolled,
  query,
  onQueryChange,
  onScrollToTop,
  children
}: MinimalSidebarViewStageProps): React.JSX.Element {
  const t = useTranslate()
  const prefersReduced = usePrefersReducedMotion()
  const reduced = prefersReduced || readPrefersReducedMotion()
  const [capsuleFocused, setCapsuleFocused] = useState(false)
  const [viewHistory, setViewHistory] = useState<{
    readonly current: MinimalSidebarView
    readonly hasSwitched: boolean
  }>(() => ({ current: activeView, hasSwitched: false }))
  if (viewHistory.current !== activeView) {
    setViewHistory({ current: activeView, hasSwitched: true })
  }
  const capsuleOpen = isScrolled || capsuleFocused
  const capsulePresence = useForkPresence(capsuleOpen)
  const shouldCascade = viewHistory.hasSwitched && !reduced

  return (
    <ForkMotionProvider>
      <div className="orca-ms-list-host">
        <div
          key={activeView}
          className={cn('orca-ms-view-stage', shouldCascade && 'is-view-entering')}
          data-view-stage={activeView}
          data-view-motion={shouldCascade ? 'cascade' : 'steady'}
        >
          {children}
        </div>
        {capsulePresence.present ? (
          <div
            className="orca-ms-floating-capsule-slot orca-fm-fade-up"
            data-fm-state={capsulePresence.state}
            data-minimal-floating-capsule=""
            inert={!capsuleOpen || undefined}
            aria-hidden={!capsuleOpen || undefined}
            onAnimationEnd={capsulePresence.onAnimationEnd}
            onFocusCapture={() => setCapsuleFocused(true)}
            onBlurCapture={(event) => {
              const next = event.relatedTarget
              if (!(next instanceof Node) || !event.currentTarget.contains(next)) {
                setCapsuleFocused(false)
              }
            }}
          >
            <FloatingActionCapsule
              query={query}
              onQueryChange={onQueryChange}
              onScrollToTop={() => {
                onScrollToTop()
                setCapsuleFocused(false)
              }}
              searchLabel={t('minimalSidebar.floatingSearchLabel', 'Quick search')}
              scrollToTopLabel={t('minimalSidebar.scrollToTop', 'Back to top')}
              placeholder={t('minimalSidebar.searchPlaceholderCompact', 'Search…')}
            />
          </div>
        ) : null}
      </div>
    </ForkMotionProvider>
  )
}
