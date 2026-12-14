import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { MinimalSidebarView } from './minimal-sidebar-types'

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
): { readonly captureScroll: (view: MinimalSidebarView) => void } {
  const scrollByViewRef = useRef<Record<MinimalSidebarView, { primary: number; lower: number }>>({
    status: { primary: 0, lower: 0 },
    bots: { primary: 0, lower: 0 },
    working: { primary: 0, lower: 0 }
  })

  const captureScroll = useCallback(
    (view: MinimalSidebarView) => {
      const root = rootRef.current
      if (!root) {
        return
      }
      const primary = root.querySelector<HTMLElement>(PRIMARY_SCROLL_SELECTOR)
      const lower = findLowerScrollContainer(root)
      scrollByViewRef.current[view] = {
        primary: primary?.scrollTop ?? 0,
        lower: lower?.scrollTop ?? 0
      }
    },
    [rootRef]
  )

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) {
      return
    }
    const saved = scrollByViewRef.current[activeView]
    const primary = root.querySelector<HTMLElement>(PRIMARY_SCROLL_SELECTOR)
    const lower = findLowerScrollContainer(root)
    if (primary) {
      primary.scrollTop = saved.primary
    }
    if (lower) {
      lower.scrollTop = saved.lower
    }
  }, [activeView, rootRef])

  return { captureScroll }
}
