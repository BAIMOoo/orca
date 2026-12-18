import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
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
import type { MinimalSidebarView } from './minimal-sidebar-types'

const WALNUT_LIST_DELAY_MS = 690
const WALNUT_LIST_STAGGER_LIMIT = 6
const WALNUT_LIST_CASCADE_SETTLE_MS = 640
const STAGGER_ROW_SELECTOR =
  '.orca-ms-proj-row, .orca-ms-row, .orca-ms-working-sec-hd, .orca-ms-working-row, .orca-ms-fallback-header, .orca-ms-empty'
const PRIMARY_SCROLL_SELECTOR =
  '.orca-ms-split-upper, .orca-ms-split-single, .orca-ms-working-scroll'

type StageMotionPhase = 'steady' | 'delay' | 'cascade'

type StageMotionState = {
  readonly view: MinimalSidebarView
  readonly phase: StageMotionPhase
}

export type MinimalSidebarViewStageProps = {
  activeView: MinimalSidebarView
  isScrolled: boolean
  isDragging?: boolean
  query: string
  onQueryChange: (value: string) => void
  onScrollToTop: () => void
  children: React.ReactNode
}

function collectVisibleRows(stageEl: HTMLDivElement): HTMLElement[] {
  const candidates = Array.from(stageEl.querySelectorAll<HTMLElement>(STAGGER_ROW_SELECTOR))
  if (candidates.length === 0) {
    return []
  }
  const viewportEl = stageEl.querySelector<HTMLElement>(PRIMARY_SCROLL_SELECTOR) ?? stageEl
  const viewportRect = viewportEl.getBoundingClientRect()
  if (viewportRect.height <= 0) {
    return candidates
  }
  const visible = candidates.filter((el) => {
    const rect = el.getBoundingClientRect()
    return rect.height > 0 && rect.bottom > viewportRect.top && rect.top < viewportRect.bottom
  })
  return visible.length > 0 ? visible : candidates
}

export function MinimalSidebarViewStage({
  activeView,
  isScrolled,
  isDragging = false,
  query,
  onQueryChange,
  onScrollToTop,
  children
}: MinimalSidebarViewStageProps): React.JSX.Element {
  const t = useTranslate()
  const prefersReduced = usePrefersReducedMotion()
  const reduced = prefersReduced || readPrefersReducedMotion()
  const stageRef = useRef<HTMLDivElement | null>(null)
  const [capsuleFocused, setCapsuleFocused] = useState(false)
  const [stageMotion, setStageMotion] = useState<StageMotionState>(() => ({
    view: activeView,
    phase: 'steady'
  }))

  if (stageMotion.view !== activeView) {
    setStageMotion({
      view: activeView,
      phase: reduced || isDragging ? 'steady' : 'delay'
    })
  } else if ((reduced || isDragging) && stageMotion.phase !== 'steady') {
    setStageMotion({
      view: activeView,
      phase: 'steady'
    })
  }

  const cancelMotion = (): void => {
    setStageMotion((current) =>
      current.phase === 'steady' ? current : { view: current.view, phase: 'steady' }
    )
  }

  useEffect(() => {
    if (reduced || isDragging || stageMotion.phase === 'steady') {
      return
    }
    if (stageMotion.phase === 'delay') {
      const timer = window.setTimeout(() => {
        setStageMotion((current) =>
          current.view === activeView && current.phase === 'delay'
            ? { view: current.view, phase: 'cascade' }
            : current
        )
      }, WALNUT_LIST_DELAY_MS)
      return () => window.clearTimeout(timer)
    }
    const settleTimer = window.setTimeout(() => {
      setStageMotion((current) =>
        current.view === activeView && current.phase === 'cascade'
          ? { view: current.view, phase: 'steady' }
          : current
      )
    }, WALNUT_LIST_CASCADE_SETTLE_MS)
    return () => window.clearTimeout(settleTimer)
  }, [activeView, isDragging, reduced, stageMotion.phase])

  useLayoutEffect(() => {
    const stageEl = stageRef.current
    if (!stageEl || reduced || isDragging || stageMotion.phase !== 'cascade') {
      return
    }
    const rows = collectVisibleRows(stageEl)
    const markedInert = new Set<HTMLElement>()
    const clearWaiting = (row: HTMLElement): void => {
      row.removeAttribute('data-ms-stagger-waiting')
      if (markedInert.delete(row)) {
        row.inert = false
      }
    }

    rows.forEach((row, index) => {
      row.setAttribute(
        'data-ms-stagger',
        index < WALNUT_LIST_STAGGER_LIMIT ? String(index) : 'rest'
      )
      if (index > 0) {
        row.setAttribute('data-ms-stagger-waiting', 'true')
        if (!row.inert) {
          row.inert = true
          markedInert.add(row)
        }
      }
    })

    const handleAnimationStart = (event: AnimationEvent): void => {
      if (
        event.animationName !== 'orca-ms-walnut-list-fall' &&
        event.animationName !== 'orca-ms-walnut-list-fade'
      ) {
        return
      }
      const target = event.target
      if (target instanceof HTMLElement && target.hasAttribute('data-ms-stagger-waiting')) {
        clearWaiting(target)
      }
    }

    stageEl.addEventListener('animationstart', handleAnimationStart)
    return () => {
      stageEl.removeEventListener('animationstart', handleAnimationStart)
      for (const row of rows) {
        row.removeAttribute('data-ms-stagger')
        clearWaiting(row)
      }
    }
  }, [activeView, isDragging, reduced, stageMotion.phase])

  const capsuleOpen = isScrolled || capsuleFocused
  const capsulePresence = useForkPresence(capsuleOpen)
  const effectivePhase: StageMotionPhase = reduced || isDragging ? 'steady' : stageMotion.phase

  return (
    <ForkMotionProvider>
      <div className="orca-ms-list-host" onPointerDownCapture={cancelMotion}>
        <div
          key={activeView}
          ref={stageRef}
          className="orca-ms-view-stage"
          data-view-stage={activeView}
          data-view-motion={effectivePhase}
          data-view-dragging={isDragging ? 'true' : undefined}
          inert={effectivePhase === 'delay' || undefined}
          onFocusCapture={cancelMotion}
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
