import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'

const DEFAULT_RATIO = 0.34
export const MINIMAL_SIDEBAR_SPLIT_DEFAULT_RATIO = DEFAULT_RATIO
const MIN_RATIO = 0.15
const MAX_RATIO = 0.85
const MIN_UPPER = 96
const MIN_LOWER = 84
const COMPACT_PX = MIN_UPPER + MIN_LOWER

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
  dropTone?: 'allowed' | 'blocked'
  containerProps?: Omit<React.HTMLAttributes<HTMLDivElement>, 'children' | 'className'> & {
    'data-drop-tone'?: string
  }
}

type ActiveDrag = {
  startLowerPx: number
  startedCollapsed: boolean
  autoExpanded: boolean
  liveLowerPx: number | null
  abort: () => void
}

const roundRatio = (v: number): number => Math.round(v * 10_000) / 10_000
const clampNum = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

export function clampMinimalSidebarSplitRatio(ratio: number): number {
  return Number.isFinite(ratio) ? roundRatio(clampNum(ratio, MIN_RATIO, MAX_RATIO)) : DEFAULT_RATIO
}

function splitMetrics(ratio: number, height: number | null) {
  const clamped = clampMinimalSidebarSplitRatio(ratio)
  const ok = height !== null && height >= COMPACT_PX
  const maxRaw = ok ? Math.min(height - MIN_UPPER, height * MAX_RATIO) : MIN_LOWER
  const minRaw = ok ? Math.max(MIN_LOWER, height * MIN_RATIO) : MIN_LOWER
  const maxPx = ok && minRaw > maxRaw ? Math.max(0, height - MIN_UPPER) : maxRaw
  const minPx = Math.min(minRaw, maxPx)
  const minRatio = ok ? clampMinimalSidebarSplitRatio(minPx / height) : MIN_RATIO
  const maxRatio = ok ? clampMinimalSidebarSplitRatio(maxPx / height) : MAX_RATIO
  const effectiveRatio = clampNum(clamped, minRatio, maxRatio)
  const lowerPx = ok ? Math.round(clampNum(clamped * height, minPx, maxPx)) : null
  return { minPx, maxPx, minRatio, maxRatio, effectiveRatio, lowerPx }
}

function clampDragPx(drag: ActiveDrag, rawPx: number, height: number, enforceMin = false): number {
  const { minPx, maxPx } = splitMetrics(DEFAULT_RATIO, height)
  const floor =
    !enforceMin && drag.startedCollapsed && drag.autoExpanded ? drag.startLowerPx : minPx
  return Math.round(clampNum(rawPx, floor, maxPx))
}

function bindRef<T>(ref: React.Ref<T> | undefined, node: T): () => void {
  if (typeof ref === 'function') {
    const cleanup = ref(node)
    return typeof cleanup === 'function' ? cleanup : () => void ref(null)
  }
  if (ref) {
    ref.current = node
    return () => void (ref.current = null)
  }
  return () => {}
}

function setCapture(el: HTMLDivElement | null, id: number, acquire: boolean): void {
  try {
    const fn = acquire ? el?.setPointerCapture : el?.releasePointerCapture
    fn?.call(el, id)
  } catch {
    // Synthetic events or uncaptured pointers may throw in jsdom/happy-dom.
  }
}

function measureBox(container: HTMLElement | null, footer: HTMLElement | null, observed?: number) {
  const footerH = Math.max(0, footer?.getBoundingClientRect().height || footer?.offsetHeight || 0)
  const rect = container?.getBoundingClientRect()
  const rectH = rect && rect.height > 0 ? rect.height : 0
  const rawH = observed && observed > 0 ? observed : rectH || container?.clientHeight || 0
  // Deduct 1px net divider height (9px hit box with -4px vertical margins).
  const height = rawH > 0 ? Math.max(0, rawH - footerH - 1) : null
  return { height, bottom: rect && rectH > 0 ? rect.bottom - footerH : 0 }
}

function paintVisual(lower: HTMLElement | null, handle: HTMLElement | null, px: number, h: number) {
  lower?.style.setProperty('flex-basis', `${px}px`)
  if (handle && h > 0) {
    handle.setAttribute('aria-valuenow', (splitMetrics(px / h, h).effectiveRatio * 100).toFixed())
  }
}

export function MinimalSidebarSplitPane(props: MinimalSidebarSplitPaneProps): React.JSX.Element {
  const { upper, lower, hasUpper, hasLower, lowerOpen, onScroll, footerSlot, dropZoneRef } = props
  const ariaLabel = props.ariaLabel ?? 'Resize split panes'
  const clampedRatio = clampMinimalSidebarSplitRatio(props.ratio ?? DEFAULT_RATIO)

  const containerRef = useRef<HTMLDivElement | null>(null)
  const lowerRef = useRef<HTMLDivElement | null>(null)
  const handleRef = useRef<HTMLDivElement | null>(null)
  const footerRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<ActiveDrag | null>(null)
  const lastResetAtRef = useRef(0)

  const [availableHeight, setAvailableHeight] = useState<number | null>(null)
  const [isDragging, setIsDragging] = useState(false)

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

  const metrics = splitMetrics(clampedRatio, availableHeight)
  const ariaNow = lowerOpen ? Math.round(metrics.effectiveRatio * 100) : 0
  const flexBasis = lowerOpen
    ? metrics.lowerPx !== null
      ? `${metrics.lowerPx}px`
      : `${roundRatio(clampedRatio * 100)}%`
    : ''
  const stateRef = useRef({ props, height: availableHeight, flexBasis, ariaNow })

  useLayoutEffect(() => {
    stateRef.current = { props, height: availableHeight, flexBasis, ariaNow }
  })

  const assignRootRef = useCallback(
    (node: HTMLDivElement | null) => {
      containerRef.current = node
      const release = node ? bindRef(dropZoneRef, node) : undefined
      return release
        ? () => {
            containerRef.current = null
            release()
          }
        : undefined
    },
    [dropZoneRef]
  )

  const hasFooter = Boolean(footerSlot)
  const getBox = (h?: number) => measureBox(containerRef.current, footerRef.current, h)
  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) {
      return
    }
    const sync = (h?: number) =>
      setAvailableHeight((p) => {
        const next = measureBox(container, footerRef.current, h).height
        return p === next ? p : next
      })
    sync()
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const ro = new ResizeObserver((es) => {
      sync(es.find((e) => e.target === container)?.contentRect?.height)
    })
    ro.observe(container)
    if (footerRef.current) {
      ro.observe(footerRef.current)
    }
    return () => ro.disconnect()
  }, [hasFooter])

  useLayoutEffect(() => {
    const lowerEl = lowerRef.current
    const drag = dragRef.current
    if (lowerEl && !drag) {
      lowerEl.style.flexBasis = flexBasis
      handleRef.current?.setAttribute('aria-valuenow', String(ariaNow))
    } else if (lowerEl && drag && drag.liveLowerPx !== null) {
      const h = getBox().height ?? availableHeight
      drag.liveLowerPx =
        h !== null && h >= COMPACT_PX ? clampDragPx(drag, drag.liveLowerPx, h) : drag.liveLowerPx
      paintVisual(lowerEl, handleRef.current, drag.liveLowerPx, h ?? 0)
    }
  }, [ariaNow, availableHeight, flexBasis, isDragging, lowerOpen, showSplit])

  useEffect(
    () => () => {
      if (dragRef.current) {
        dragRef.current.abort()
        dragRef.current = null
        stateRef.current?.props.onDragStateChange?.(false)
      }
    },
    [showSplit]
  )

  const triggerReset = (e?: React.MouseEvent) => {
    e?.preventDefault()
    e?.stopPropagation()
    const now = Date.now()
    if (now - lastResetAtRef.current >= 80) {
      lastResetAtRef.current = now
      const p = stateRef.current?.props ?? props
      ;(p.onRatioReset ?? (() => p.onRatioChange(DEFAULT_RATIO)))()
    }
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    if (dragRef.current !== null || event.detail >= 2) {
      if (dragRef.current === null) {
        triggerReset()
      }
      return
    }
    const { currentTarget: handleEl, pointerId, clientY: startY } = event
    setCapture(handleEl, pointerId, true)
    const box = getBox()
    const liveH = box.height ?? availableHeight ?? 0
    const m = Math.max(
      0,
      lowerRef.current?.getBoundingClientRect().height || lowerRef.current?.clientHeight || 0
    )
    const startLowerPx =
      lowerOpen && m === 0 && liveH >= COMPACT_PX
        ? (splitMetrics(clampedRatio, liveH).lowerPx ?? 0)
        : m
    let hasMoved = false
    let rafId = 0
    let paintQueued = false
    const drag: ActiveDrag = {
      startLowerPx,
      startedCollapsed: !lowerOpen,
      autoExpanded: false,
      liveLowerPx: null,
      abort: () => {}
    }
    const isSame = (e: PointerEvent) =>
      dragRef.current === drag && (!Number.isFinite(e.pointerId) || e.pointerId === pointerId)

    const finish = (commit: boolean) => {
      if (dragRef.current !== drag) {
        return
      }
      drag.abort()
      dragRef.current = null
      const cur = stateRef.current
      const h = getBox().height ?? cur?.height ?? 0
      setIsDragging(false)
      cur?.props.onDragStateChange?.(false)
      if (commit && hasMoved && drag.liveLowerPx !== null && h >= COMPACT_PX) {
        const finalPx = clampDragPx(drag, drag.liveLowerPx, h, true)
        setAvailableHeight((p) => (p === h ? p : h))
        paintVisual(lowerRef.current, handleRef.current, finalPx, h)
        cur?.props.onRatioChange(clampMinimalSidebarSplitRatio(finalPx / h))
      } else {
        lowerRef.current?.style.setProperty('flex-basis', cur.flexBasis)
        handleRef.current?.setAttribute('aria-valuenow', String(cur.ariaNow))
      }
    }

    const onMove = (e: PointerEvent) => {
      if (!isSame(e)) {
        return
      }
      if (e.buttons === 0) {
        finish(true)
        return
      }
      const deltaUp = startY - e.clientY
      if (drag.startedCollapsed && !drag.autoExpanded) {
        if (deltaUp <= 16) {
          return
        }
        drag.autoExpanded = true
        stateRef.current?.props.onAutoExpandLower?.()
      }
      hasMoved = hasMoved || deltaUp !== 0
      const liveBox = getBox()
      const h = liveBox.height ?? stateRef.current?.height ?? 0
      if (h < COMPACT_PX) {
        return
      }
      drag.liveLowerPx = clampDragPx(
        drag,
        startLowerPx + deltaUp + (liveBox.bottom - box.bottom),
        h
      )
      if (!paintQueued) {
        paintQueued = true
        rafId = requestAnimationFrame(() => {
          paintQueued = false
          if (dragRef.current === drag && drag.liveLowerPx !== null) {
            paintVisual(lowerRef.current, handleRef.current, drag.liveLowerPx, getBox().height ?? h)
          }
        })
      }
    }

    const onEnd = (e: PointerEvent) => {
      if (isSame(e)) {
        finish(e.type !== 'pointercancel')
      }
    }
    const onBlur = () => finish(true)
    const onHide = () => document.hidden && finish(true)
    drag.abort = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
      handleEl.removeEventListener('lostpointercapture', onEnd)
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', onHide)
      cancelAnimationFrame(rafId)
      paintQueued = false
      setCapture(handleEl, pointerId, false)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
    handleEl.addEventListener('lostpointercapture', onEnd)
    window.addEventListener('blur', onBlur)
    document.addEventListener('visibilitychange', onHide)
    dragRef.current = drag
    setIsDragging(true)
    props.onDragStateChange?.(true)
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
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
    const live = splitMetrics(clampedRatio, getBox().height ?? availableHeight)
    const step = event.key === 'ArrowUp' ? 0.05 : -0.05
    const next = clampMinimalSidebarSplitRatio(
      clampNum(roundRatio(live.effectiveRatio + step), live.minRatio, live.maxRatio)
    )
    if (next !== live.effectiveRatio) {
      props.onRatioChange(next)
    }
  }

  const cls = cn(
    'orca-ms-scroll orca-ms-split-pane',
    !bothSides && 'is-single',
    compactScroll && 'is-compact-scroll',
    showSplit && !lowerOpen && 'is-lower-collapsed',
    isDragging && 'is-dragging',
    props.className
  )
  const sepCls = cn(
    'orca-ms-split-handle',
    isDragging && 'is-dragging',
    !lowerOpen && 'is-lower-collapsed'
  )
  const lowCls = cn('orca-ms-split-lower', lowerOpen ? 'scrollbar-sleek' : 'is-collapsed')
  const mode = !bothSides ? 'single' : compactScroll ? 'compact' : lowerOpen ? 'split' : 'docked'
  return (
    <div
      {...props.containerProps}
      ref={assignRootRef}
      className={cls}
      data-drop-tone={props.dropTone ?? props.containerProps?.['data-drop-tone']}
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
            aria-valuemin={lowerOpen ? Math.round(metrics.minRatio * 100) : 0}
            aria-valuemax={Math.round(metrics.maxRatio * 100)}
            aria-valuenow={ariaNow}
            tabIndex={0}
            className={sepCls}
            data-split-handle=""
            onPointerDown={handlePointerDown}
            onDoubleClick={triggerReset}
            onKeyDown={handleKeyDown}
          />
          <div ref={lowerRef} className={lowCls} onScrollCapture={onScroll}>
            {lower}
          </div>
        </>
      ) : (
        <div className="orca-ms-split-single scrollbar-sleek" onScrollCapture={onScroll}>
          {compactScroll ? upper : hasLower && !hasUpper ? lower : (upper ?? lower)}
          {compactScroll && <div className="orca-ms-split-compact-lower">{lower}</div>}
        </div>
      )}
      {footerSlot && (
        <div ref={footerRef} className="orca-ms-split-footer">
          {footerSlot}
        </div>
      )}
    </div>
  )
}
