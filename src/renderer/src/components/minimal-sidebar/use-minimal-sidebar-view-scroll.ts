import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { motionSafeScrollBehavior } from '@/hooks/theme/usePrefersReducedMotion'
import type { MinimalSidebarView } from './minimal-sidebar-types'

const FLOATING_CAPSULE_SCROLL_THRESHOLD_PX = 48

export function useMinimalSidebarElementWidth(
  elementRef: RefObject<HTMLElement | null>
): number | null {
  const [width, setWidth] = useState<number | null>(null)

  useLayoutEffect(() => {
    const el = elementRef.current
    if (!el) {
      return
    }
    const syncWidth = (observedBorderWidth?: number, observedContentWidth?: number): void => {
      const raw =
        observedBorderWidth && observedBorderWidth > 0
          ? observedBorderWidth
          : el.getBoundingClientRect().width || el.offsetWidth || observedContentWidth || 0
      const next = raw > 0 ? Math.round(raw) : null
      setWidth((prev) => (prev === next ? prev : next))
    }
    syncWidth()
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver((entries) => {
      const entry = entries.find((candidate) => candidate.target === el)
      syncWidth(entry?.borderBoxSize?.[0]?.inlineSize, entry?.contentRect?.width)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [elementRef])

  return width
}

const PRIMARY_SCROLL_SELECTOR =
  '.orca-ms-split-upper, .orca-ms-split-single, .orca-ms-working-scroll'
const LOWER_SCROLL_SELECTOR = '.orca-ms-split-lower:not(.is-collapsed)'

function findLowerScrollContainer(root: HTMLElement): HTMLElement | null {
  return (
    root.querySelector<HTMLElement>('.orca-ms-fallback-body') ??
    root.querySelector<HTMLElement>(LOWER_SCROLL_SELECTOR)
  )
}

export function useMinimalSidebarViewScroll(
  rootRef: RefObject<HTMLDivElement | null>,
  activeView: MinimalSidebarView
): {
  readonly captureScroll: (view: MinimalSidebarView) => void
  readonly isScrolled: boolean
  readonly scrollToTop: () => void
} {
  const scrollByViewRef = useRef<Record<MinimalSidebarView, { primary: number; lower: number }>>({
    status: { primary: 0, lower: 0 },
    bots: { primary: 0, lower: 0 },
    working: { primary: 0, lower: 0 }
  })
  const [scrolledByView, setScrolledByView] = useState<Record<MinimalSidebarView, boolean>>({
    status: false,
    bots: false,
    working: false
  })

  const captureScroll = useCallback(
    (view: MinimalSidebarView) => {
      const root = rootRef.current
      if (!root) {
        return
      }
      const primary = root.querySelector<HTMLElement>(PRIMARY_SCROLL_SELECTOR)
      const lower = findLowerScrollContainer(root)
      const primaryTop = primary?.scrollTop ?? 0
      scrollByViewRef.current[view] = {
        primary: primaryTop,
        lower: lower?.scrollTop ?? 0
      }
      const nextScrolled = primaryTop > FLOATING_CAPSULE_SCROLL_THRESHOLD_PX
      setScrolledByView((prev) =>
        prev[view] === nextScrolled ? prev : { ...prev, [view]: nextScrolled }
      )
    },
    [rootRef]
  )

  const scrollToTop = useCallback(() => {
    const root = rootRef.current
    if (!root) {
      return
    }
    const primary = root.querySelector<HTMLElement>(PRIMARY_SCROLL_SELECTOR)
    if (primary) {
      const behavior = motionSafeScrollBehavior('smooth')
      if (behavior === 'smooth' && typeof primary.scrollTo === 'function') {
        primary.scrollTo({ top: 0, behavior: 'smooth' })
      } else {
        primary.scrollTop = 0
      }
    }
    scrollByViewRef.current[activeView] = {
      ...scrollByViewRef.current[activeView],
      primary: 0
    }
    setScrolledByView((prev) => (prev[activeView] ? { ...prev, [activeView]: false } : prev))
  }, [activeView, rootRef])

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) {
      return
    }
    const saved = scrollByViewRef.current[activeView]
    const applySaved = (): boolean => {
      const primary = root.querySelector<HTMLElement>(PRIMARY_SCROLL_SELECTOR)
      const lower = findLowerScrollContainer(root)
      let needsRetry = false
      if (primary) {
        primary.scrollTop = saved.primary
        if (saved.primary > 0 && primary.scrollTop < saved.primary) {
          needsRetry = true
        }
      }
      if (lower) {
        lower.scrollTop = saved.lower
        if (saved.lower > 0 && lower.scrollTop < saved.lower) {
          needsRetry = true
        }
      }
      return needsRetry
    }
    if (!applySaved() || typeof window === 'undefined') {
      return
    }
    const frame = window.requestAnimationFrame(() => {
      applySaved()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [activeView, rootRef])

  return { captureScroll, isScrolled: scrolledByView[activeView], scrollToTop }
}
