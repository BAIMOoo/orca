import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'

export const MINIMAL_SIDEBAR_SPLIT_DEFAULT_RATIO = 0.34
export const MINIMAL_SIDEBAR_SPLIT_MIN_RATIO = 0.15
export const MINIMAL_SIDEBAR_SPLIT_MAX_RATIO = 0.85
const MIN_UPPER_PX = 96
const MIN_LOWER_PX = 84
const COMPACT_PX = MIN_UPPER_PX + MIN_LOWER_PX
const EXPAND_DRAG_PX = 16
const KEY_STEP = 0.05
const DOUBLE_CLICK_GUARD_MS = 80
const RATIO_PRECISION = 10_000

export type MinimalSidebarSplitPaneProps = {
  upper: React.ReactNode
  lower: React.ReactNode
  hasUpper: boolean
  hasLower: boolean
  lowerOpen: boolean
  ratio?: number
  onRatioChange: (nextRatio: number) => void
  onRatioReset?: () => void
  onAutoExpandLower?: () => void
  onScroll?: () => void
  onDragStateChange?: (dragging: boolean) => void
  footerSlot?: React.ReactNode
  ariaLabel?: string
  className?: string
  dropZoneRef?: React.Ref<HTMLDivElement>
}

type ActiveDrag = {
  pointerId: number
  startY: number
  startLowerPx: number
  availableHeight: number
  startedCollapsed: boolean
  autoExpanded?: boolean
  hasMoved?: boolean
  pendingLowerPx?: number
  latestRatio?: number
  rafId?: number
  cleanup: () => void
}

const roundRatio = (v: number): number => Math.round(v * RATIO_PRECISION) / RATIO_PRECISION

export function clampMinimalSidebarSplitRatio(ratio: number): number {
  const min = MINIMAL_SIDEBAR_SPLIT_MIN_RATIO
  const max = MINIMAL_SIDEBAR_SPLIT_MAX_RATIO
  return Number.isFinite(ratio)
    ? roundRatio(Math.min(max, Math.max(min, ratio)))
    : MINIMAL_SIDEBAR_SPLIT_DEFAULT_RATIO
}

function resolveSplitBounds(height: number): [number, number] {
  const minPx = Math.max(MIN_LOWER_PX, height * MINIMAL_SIDEBAR_SPLIT_MIN_RATIO)
  const maxPx = Math.min(height - MIN_UPPER_PX, height * MINIMAL_SIDEBAR_SPLIT_MAX_RATIO)
  const fallback = Math.max(0, height - MIN_UPPER_PX)
  return minPx > maxPx ? [fallback, fallback] : [minPx, maxPx]
}

export function computeMinimalSidebarSplitLowerPx(ratio: number, availableHeight: number): number {
  const [minPx, maxPx] = resolveSplitBounds(availableHeight)
  const raw = clampMinimalSidebarSplitRatio(ratio) * availableHeight
  return Math.round(Math.min(maxPx, Math.max(minPx, raw)))
}

function formatFlexBasis(open: boolean, ratio: number, height: number | null): string {
  if (!open) {
    return ''
  }
  return height !== null && height >= COMPACT_PX
    ? `${computeMinimalSidebarSplitLowerPx(ratio, height)}px`
    : `${roundRatio(ratio * 100)}%`
}

function setCapture(el: HTMLDivElement | null, id: number, acquire: boolean): void {
  try {
    if (acquire) {
      el?.setPointerCapture?.(id)
    } else if (el?.hasPointerCapture?.(id)) {
      el.releasePointerCapture?.(id)
    }
  } catch {
    // Synthetic events in jsdom/happy-dom may reject pointer capture.
  }
}

function readHeight(el: HTMLElement | null, useOffset = false): number {
  const h = el
    ? el.getBoundingClientRect().height || (useOffset ? el.offsetHeight : el.clientHeight)
    : 0
  return Number.isFinite(h) && h > 0 ? h : 0
}

function applyDragVisual(
  drag: ActiveDrag,
  lower: HTMLElement | null,
  handle: HTMLElement | null
): void {
  if (drag.pendingLowerPx !== undefined && lower) {
    lower.style.flexBasis = `${drag.pendingLowerPx}px`
  }
  if (drag.latestRatio !== undefined && handle) {
    handle.setAttribute('aria-valuenow', String(Math.round(drag.latestRatio * 100)))
  }
}

export function MinimalSidebarSplitPane(props: MinimalSidebarSplitPaneProps): React.JSX.Element {
  const { upper, lower, hasUpper, hasLower, lowerOpen, onScroll, footerSlot, className } = props
  const { dropZoneRef } = props
  const ariaLabel = props.ariaLabel ?? 'Resize split panes'
  const clampedRatio = clampMinimalSidebarSplitRatio(
    props.ratio ?? MINIMAL_SIDEBAR_SPLIT_DEFAULT_RATIO
  )

  const containerRef = useRef<HTMLDivElement | null>(null)
  const lowerRef = useRef<HTMLDivElement | null>(null)
  const handleRef = useRef<HTMLDivElement | null>(null)
  const footerRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<ActiveDrag | null>(null)
  const lastResetAtRef = useRef(0)
  const stateRef = useRef({ props, clampedRatio, flexBasis: '' })

  const [availableHeight, setAvailableHeight] = useState<number | null>(null)
  const [isDragging, setIsDragging] = useState(false)

  const assignRootRef = useCallback(
    (node: HTMLDivElement | null) => {
      containerRef.current = node
      if (typeof dropZoneRef === 'function') {
        dropZoneRef(node)
      } else if (dropZoneRef) {
        dropZoneRef.current = node
      }
    },
    [dropZoneRef]
  )

  const measureAvailable = (): number | null => {
    const h = readHeight(containerRef.current)
    return h > 0 ? Math.max(0, h - readHeight(footerRef.current, true)) : null
  }

  const hasFooter = Boolean(footerSlot)
  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) {
      return
    }
    const update = (next: number | null): void =>
      setAvailableHeight((prev) => (prev === next ? prev : next))
    update(measureAvailable())
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver((entries) => {
      const h = entries.find((e) => e.target === container)?.contentRect?.height
      update(
        typeof h === 'number' && Number.isFinite(h) && h > 0
          ? Math.max(0, h - readHeight(footerRef.current, true))
          : measureAvailable()
      )
    })
    observer.observe(container)
    if (footerRef.current) {
      observer.observe(footerRef.current)
    }
    return () => observer.disconnect()
  }, [hasFooter])

  const bothSides = hasUpper && hasLower
  const compactScroll = bothSides && availableHeight !== null && availableHeight < COMPACT_PX
  const showSplit = bothSides && !compactScroll
  const [prevShowSplit, setPrevShowSplit] = useState(showSplit)
  if (prevShowSplit !== showSplit) {
    setPrevShowSplit(showSplit)
    if (!showSplit && isDragging) {
      setIsDragging(false)
    }
  }
  const flexBasis = formatFlexBasis(lowerOpen, clampedRatio, availableHeight)
  stateRef.current = { props, clampedRatio, flexBasis }

  useLayoutEffect(() => {
    const lowerEl = lowerRef.current
    if (!lowerEl) {
      return
    }
    const drag = dragRef.current
    if (!drag) {
      lowerEl.style.flexBasis = flexBasis
    } else if (drag.pendingLowerPx !== undefined) {
      lowerEl.style.flexBasis = `${drag.pendingLowerPx}px`
    }
  }, [flexBasis, isDragging, lowerOpen, showSplit])

  useEffect(() => {
    const abort = (): void => {
      if (dragRef.current) {
        dragRef.current.cleanup()
        dragRef.current = null
        stateRef.current.props.onDragStateChange?.(false)
      }
    }
    if (!showSplit) {
      abort()
    }
    return abort
  }, [showSplit])

  const triggerReset = (): void => {
    const now = Date.now()
    if (now - lastResetAtRef.current >= DOUBLE_CLICK_GUARD_MS) {
      lastResetAtRef.current = now
      stateRef.current.props.onRatioReset?.()
    }
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    // Prevented pointerdown can suppress native dblclick in Chromium; handle detail>=2 here too.
    if (event.detail >= 2) {
      triggerReset()
      return
    }
    dragRef.current?.cleanup()
    setCapture(event.currentTarget, event.pointerId, true)

    const dragHeight = measureAvailable() ?? availableHeight ?? 0
    const measuredLowerPx = readHeight(lowerRef.current)
    const startLowerPx =
      lowerOpen && measuredLowerPx === 0 && dragHeight > 0
        ? computeMinimalSidebarSplitLowerPx(clampedRatio, dragHeight)
        : measuredLowerPx

    const drag: ActiveDrag = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startLowerPx,
      availableHeight: dragHeight,
      startedCollapsed: !lowerOpen,
      cleanup: () => {}
    }

    const isSame = (e: PointerEvent): boolean =>
      dragRef.current === drag && (!Number.isFinite(e.pointerId) || e.pointerId === drag.pointerId)

    const onMove = (e: PointerEvent): void => {
      if (!isSame(e)) {
        return
      }
      const deltaUp = drag.startY - e.clientY
      if (drag.startedCollapsed && !drag.autoExpanded) {
        if (deltaUp <= EXPAND_DRAG_PX) {
          return
        }
        drag.autoExpanded = true
        drag.hasMoved = true
        stateRef.current.props.onAutoExpandLower?.()
      }
      drag.hasMoved ||= deltaUp !== 0
      if (drag.availableHeight <= 0) {
        return
      }
      const [minPx, maxPx] = resolveSplitBounds(drag.availableHeight)
      const nextPx = Math.round(Math.min(maxPx, Math.max(minPx, drag.startLowerPx + deltaUp)))
      drag.pendingLowerPx = nextPx
      drag.latestRatio = clampMinimalSidebarSplitRatio(nextPx / drag.availableHeight)
      if (drag.rafId === undefined) {
        if (typeof requestAnimationFrame !== 'function') {
          applyDragVisual(drag, lowerRef.current, handleRef.current)
        } else {
          drag.rafId = requestAnimationFrame(() => {
            drag.rafId = undefined
            if (dragRef.current === drag) {
              applyDragVisual(drag, lowerRef.current, handleRef.current)
            }
          })
        }
      }
    }

    const finish =
      (commit: boolean) =>
      (e: PointerEvent): void => {
        if (!isSame(e)) {
          return
        }
        drag.cleanup()
        dragRef.current = null
        const cur = stateRef.current
        if (commit) {
          applyDragVisual(drag, lowerRef.current, handleRef.current)
        } else {
          if (lowerRef.current) {
            lowerRef.current.style.flexBasis = cur.flexBasis
          }
          handleRef.current?.setAttribute(
            'aria-valuenow',
            String(cur.props.lowerOpen ? Math.round(cur.clampedRatio * 100) : 0)
          )
        }
        setIsDragging(false)
        cur.props.onDragStateChange?.(false)
        if (commit && drag.hasMoved && drag.latestRatio !== undefined) {
          cur.props.onRatioChange(drag.latestRatio)
        }
      }

    const onUp = finish(true)
    const onCancel = finish(false)
    drag.cleanup = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      if (drag.rafId !== undefined) {
        cancelAnimationFrame(drag.rafId)
        drag.rafId = undefined
      }
      setCapture(handleRef.current, drag.pointerId, false)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    dragRef.current = drag
    setIsDragging(true)
    props.onDragStateChange?.(true)
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    if (!lowerOpen) {
      if (event.key === 'ArrowUp') {
        props.onAutoExpandLower?.()
      }
      return
    }
    const nextRatio = clampMinimalSidebarSplitRatio(
      clampedRatio + (event.key === 'ArrowUp' ? KEY_STEP : -KEY_STEP)
    )
    if (nextRatio !== clampedRatio) {
      props.onRatioChange(nextRatio)
    }
  }

  const mode = !bothSides ? 'single' : compactScroll ? 'compact' : lowerOpen ? 'split' : 'docked'
  const singleContent = hasLower && !hasUpper ? lower : (upper ?? lower)

  return (
    <div
      ref={assignRootRef}
      className={cn(
        'orca-ms-split-pane',
        !bothSides && 'is-single',
        compactScroll && 'is-compact-scroll',
        showSplit && !lowerOpen && 'is-lower-collapsed',
        isDragging && 'is-dragging',
        className
      )}
      data-split-mode={mode}
    >
      {showSplit ? (
        <>
          <div className="orca-ms-split-upper scrollbar-sleek" onScrollCapture={onScroll}>
            {upper}
          </div>
          <div
            ref={handleRef}
            role="separator"
            aria-orientation="horizontal"
            aria-label={ariaLabel}
            aria-valuemin={15}
            aria-valuemax={85}
            aria-valuenow={lowerOpen ? Math.round(clampedRatio * 100) : 0}
            tabIndex={0}
            className={cn(
              'orca-ms-split-handle',
              isDragging && 'is-dragging',
              !lowerOpen && 'is-lower-collapsed'
            )}
            data-split-handle=""
            onPointerDown={handlePointerDown}
            onDoubleClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
              triggerReset()
            }}
            onKeyDown={handleKeyDown}
          />
          <div
            ref={lowerRef}
            className={cn('orca-ms-split-lower', lowerOpen ? 'scrollbar-sleek' : 'is-collapsed')}
            onScrollCapture={onScroll}
          >
            {lower}
          </div>
        </>
      ) : (
        <div className="orca-ms-split-single scrollbar-sleek" onScrollCapture={onScroll}>
          {compactScroll ? (
            <>
              {upper}
              <div className="orca-ms-split-compact-lower">{lower}</div>
            </>
          ) : (
            singleContent
          )}
        </div>
      )}
      {footerSlot ? (
        <div ref={footerRef} className="orca-ms-split-footer">
          {footerSlot}
        </div>
      ) : null}
    </div>
  )
}
