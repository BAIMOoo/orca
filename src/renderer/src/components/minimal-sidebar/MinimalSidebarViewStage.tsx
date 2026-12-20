import React, { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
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
import {
  readThemeTransitionDisabled,
  subscribeThemeTransitionDisabled
} from './minimal-sidebar-walnut-deck'

const WALNUT_LIST_DELAY_MS = 690
const WALNUT_LIST_STAGGER_LIMIT = 6
const MAX_STAGGER_VISIBLE_ROWS = 16
const WALNUT_LIST_CASCADE_SETTLE_MS = 640
const STAGGER_ROW_SELECTOR =
  '.orca-ms-proj-row, .orca-ms-row, .orca-ms-working-sec-hd, .orca-ms-working-row, .orca-ms-fallback-header, .orca-ms-empty'
const PRIMARY_SCROLL_SELECTOR =
  '.orca-ms-split-upper, .orca-ms-split-lower, .orca-ms-split-single, .orca-ms-working-scroll'

type StageMotionPhase = 'steady' | 'delay' | 'cascade'

type StageMotionState = {
  readonly view: MinimalSidebarView
  readonly phase: StageMotionPhase
}

export type MinimalSidebarViewStageProps = {
  activeView: MinimalSidebarView
  renderedView?: MinimalSidebarView
  isScrolled: boolean
  isDragging?: boolean
  hasSearchQuery?: boolean
  query: string
  onQueryChange: (value: string) => void
  onScrollToTop: () => void
  onCancelMotion?: () => void
  children: React.ReactNode
}

function allocateVisibleRowBudget(
  perViewportVisible: readonly (readonly HTMLElement[])[]
): HTMLElement[] {
  if (perViewportVisible.length === 0) {
    return []
  }
  if (perViewportVisible.length === 1) {
    return perViewportVisible[0]!.slice(0, MAX_STAGGER_VISIBLE_ROWS)
  }
  let totalVisible = 0
  for (const pane of perViewportVisible) {
    totalVisible += pane.length
  }
  if (totalVisible <= MAX_STAGGER_VISIBLE_ROWS) {
    return perViewportVisible.flat()
  }

  const fairShare = Math.floor(MAX_STAGGER_VISIBLE_ROWS / perViewportVisible.length)
  const allocations = perViewportVisible.map((pane) => Math.min(pane.length, fairShare))
  let remaining = MAX_STAGGER_VISIBLE_ROWS - allocations.reduce((sum, count) => sum + count, 0)

  for (let i = 0; i < perViewportVisible.length && remaining > 0; i += 1) {
    const spare = perViewportVisible[i]!.length - allocations[i]!
    if (spare <= 0) {
      continue
    }
    const grant = Math.min(spare, remaining)
    allocations[i] = allocations[i]! + grant
    remaining -= grant
  }

  const result: HTMLElement[] = []
  for (let i = 0; i < perViewportVisible.length; i += 1) {
    result.push(...perViewportVisible[i]!.slice(0, allocations[i]))
  }
  return result
}

function collectVisibleRows(stageEl: HTMLDivElement): HTMLElement[] {
  const matchedViewports = Array.from(
    stageEl.querySelectorAll<HTMLElement>(PRIMARY_SCROLL_SELECTOR)
  )
  const viewports = matchedViewports.length > 0 ? matchedViewports : [stageEl]
  const perViewportVisible: HTMLElement[][] = []
  const fallbackCandidates: HTMLElement[] = []
  let hasMeasuredViewport = false
  let hasMeasuredRow = false

  for (const viewportEl of viewports) {
    const candidates = Array.from(viewportEl.querySelectorAll<HTMLElement>(STAGGER_ROW_SELECTOR))
    if (candidates.length === 0) {
      continue
    }
    if (fallbackCandidates.length < MAX_STAGGER_VISIBLE_ROWS) {
      for (const el of candidates) {
        fallbackCandidates.push(el)
        if (fallbackCandidates.length >= MAX_STAGGER_VISIBLE_ROWS) {
          break
        }
      }
    }
    const viewportRect = viewportEl.getBoundingClientRect()
    if (viewportRect.height <= 0) {
      continue
    }
    hasMeasuredViewport = true
    const paneVisible: HTMLElement[] = []
    for (const el of candidates) {
      const rect = el.getBoundingClientRect()
      if (rect.height <= 0) {
        continue
      }
      hasMeasuredRow = true
      if (rect.top >= viewportRect.bottom) {
        break
      }
      if (rect.bottom > viewportRect.top) {
        paneVisible.push(el)
        if (paneVisible.length >= MAX_STAGGER_VISIBLE_ROWS) {
          break
        }
      }
    }
    if (paneVisible.length > 0) {
      perViewportVisible.push(paneVisible)
    }
  }

  if (perViewportVisible.length > 0 || (hasMeasuredViewport && hasMeasuredRow)) {
    return allocateVisibleRowBudget(perViewportVisible)
  }
  if (fallbackCandidates.length > 0) {
    return fallbackCandidates
  }
  return Array.from(stageEl.querySelectorAll<HTMLElement>(STAGGER_ROW_SELECTOR)).slice(
    0,
    MAX_STAGGER_VISIBLE_ROWS
  )
}

export function MinimalSidebarViewStage({
  activeView,
  renderedView,
  isScrolled,
  isDragging = false,
  hasSearchQuery = false,
  query,
  onQueryChange,
  onScrollToTop,
  onCancelMotion,
  children
}: MinimalSidebarViewStageProps): React.JSX.Element {
  const t = useTranslate()
  const prefersReduced = usePrefersReducedMotion()
  const themeTransitionDisabled = useSyncExternalStore(
    subscribeThemeTransitionDisabled,
    readThemeTransitionDisabled,
    () => false
  )
  const reduced = prefersReduced || readPrefersReducedMotion() || themeTransitionDisabled
  const instant = reduced || isDragging || hasSearchQuery
  const contentView = renderedView ?? activeView
  const stageRef = useRef<HTMLDivElement | null>(null)
  const [capsuleFocused, setCapsuleFocused] = useState(false)
  const [stageMotion, setStageMotion] = useState<StageMotionState>(() => ({
    view: activeView,
    phase: 'steady'
  }))

  if (stageMotion.view !== activeView) {
    setStageMotion({
      view: activeView,
      phase: instant ? 'steady' : 'delay'
    })
  } else if (instant && stageMotion.phase !== 'steady') {
    setStageMotion({
      view: activeView,
      phase: 'steady'
    })
  }

  const cancelMotion = (): void => {
    setStageMotion((current) =>
      current.phase === 'steady' ? current : { view: current.view, phase: 'steady' }
    )
    onCancelMotion?.()
  }

  useEffect(() => {
    if (instant || stageMotion.phase === 'steady') {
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
  }, [activeView, instant, stageMotion.phase])

  useLayoutEffect(() => {
    const stageEl = stageRef.current
    if (!stageEl || instant || stageMotion.phase !== 'cascade' || contentView !== activeView) {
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
  }, [activeView, contentView, instant, stageMotion.phase])

  const capsuleOpen = isScrolled || capsuleFocused
  const capsulePresence = useForkPresence(capsuleOpen)
  const effectivePhase: StageMotionPhase = instant ? 'steady' : stageMotion.phase

  return (
    <ForkMotionProvider>
      <div className="orca-ms-list-host" onPointerDownCapture={cancelMotion}>
        <div
          key={contentView}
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
