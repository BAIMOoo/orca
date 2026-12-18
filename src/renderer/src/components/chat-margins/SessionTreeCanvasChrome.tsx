import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject
} from 'react'
import { ChevronsDownUp, ChevronsUpDown, Crosshair, Maximize, Minus, Plus } from 'lucide-react'
import { cn } from '@/lib/class-names'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import { formatTreeNodeHoverMeta } from './chat-margins-lineage'
import type { PositionedTreeEdge, PositionedTreeNode } from './chat-margins-tree-layout'
import {
  computeTreeTooltipPosition,
  formatTreeNodeCreatedAt
} from './chat-margins-tree-panel-geometry'
import { SessionTreeStatusIndicator, treeStatusColorVar } from './SessionTreeStatusIndicator'

const TREE_TOOLBAR_COMPACT_WIDTH_PX = 360
const TOOLTIP_HIDE_DELAY_MS = 160

/** Scrolls an overflowing detail popover with keyboard keys (PageDown/PageUp/Arrows/Home/End). */
export function scrollTreeTooltipByKey(tipEl: HTMLElement | null, key: string): boolean {
  if (!tipEl) {
    return false
  }
  const maxScroll = tipEl.scrollHeight - tipEl.clientHeight
  if (maxScroll <= 0) {
    return false
  }
  const pageStep = Math.max(24, tipEl.clientHeight - 20)
  const targetTop: Record<string, number> = {
    PageDown: tipEl.scrollTop + pageStep,
    PageUp: tipEl.scrollTop - pageStep,
    ArrowDown: tipEl.scrollTop + 32,
    ArrowUp: tipEl.scrollTop - 32,
    Home: 0,
    End: maxScroll
  }
  const nextTop = targetTop[key]
  if (nextTop === undefined) {
    return false
  }
  tipEl.scrollTop = Math.max(0, Math.min(maxScroll, nextTop))
  return true
}

export function useSessionTreeTooltip(viewportRef: RefObject<HTMLDivElement | null>) {
  const tipRef = useRef<HTMLDivElement | null>(null)
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const tipHoveredRef = useRef(false)
  const [inspected, setInspected] = useState<{
    item: PositionedTreeNode
    anchorX: number
    anchorY: number
  } | null>(null)

  const cancelHide = (): void => {
    if (hideTimerRef.current !== null) {
      clearTimeout(hideTimerRef.current)
      hideTimerRef.current = null
    }
  }
  const clearNow = (): void => {
    cancelHide()
    tipHoveredRef.current = false
    setInspected(null)
  }
  const inTip = (node: EventTarget | null): boolean =>
    node instanceof Node && Boolean(tipRef.current?.contains(node))
  const isCardOrTip = (node: EventTarget | null): boolean =>
    inTip(node) || (node instanceof Element && node.closest('[data-tree-node-id]') !== null)
  const scheduleHide = (): void => {
    cancelHide()
    hideTimerRef.current = setTimeout(() => {
      hideTimerRef.current = null
      if (!tipHoveredRef.current && !inTip(document.activeElement)) {
        setInspected(null)
      }
    }, TOOLTIP_HIDE_DELAY_MS)
  }

  useEffect(() => cancelHide, [])

  return {
    tipRef,
    inspected,
    clearNow,
    onHoverNode: (event: MouseEvent<HTMLDivElement> | null, item: PositionedTreeNode | null) => {
      if (!item) {
        if (inTip(event?.relatedTarget ?? null)) {
          cancelHide()
          return
        }
        scheduleHide()
        return
      }
      cancelHide()
      const rect = viewportRef.current?.getBoundingClientRect()
      setInspected({
        item,
        anchorX: event ? (rect ? event.clientX - rect.left : event.clientX) : 0,
        anchorY: event ? (rect ? event.clientY - rect.top : event.clientY) : 0
      })
    },
    onFocusCard: (item: PositionedTreeNode, anchorX: number, anchorY: number) => {
      cancelHide()
      setInspected((prev) =>
        prev?.item.node.id === item.node.id ? { ...prev, item } : { item, anchorX, anchorY }
      )
    },
    onBlurCard: (event: FocusEvent<HTMLDivElement>) => {
      if (inTip(event.relatedTarget)) {
        cancelHide()
        return
      }
      if (!tipHoveredRef.current) {
        clearNow()
      }
    },
    onCardKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      if (scrollTreeTooltipByKey(tipRef.current, event.key)) {
        event.preventDefault()
        event.stopPropagation()
      }
    },
    onTipMouseEnter: () => {
      tipHoveredRef.current = true
      cancelHide()
    },
    onTipMouseLeave: (event: MouseEvent<HTMLDivElement>) => {
      tipHoveredRef.current = false
      if (!isCardOrTip(event.relatedTarget)) {
        scheduleHide()
      }
    },
    onTipBlur: (event: FocusEvent<HTMLDivElement>) => {
      if (!isCardOrTip(event.relatedTarget) && !tipHoveredRef.current) {
        clearNow()
      }
    }
  }
}

type TipMeasure = { key: string; width: number; height: number; scrollable: boolean }

export function SessionTreeTooltip({
  tipRef,
  ...props
}: {
  tipRef: RefObject<HTMLDivElement | null>
  item: PositionedTreeNode
  anchorX: number
  anchorY: number
  viewportWidth: number
  viewportHeight: number
  bottomClearancePx?: number
  copy: ChatMarginsCopy
  onMouseEnter: () => void
  onMouseLeave: (event: MouseEvent<HTMLDivElement>) => void
  onBlur: (event: FocusEvent<HTMLDivElement>) => void
}): React.JSX.Element {
  const { item, copy } = props
  const measureKey = `${item.node.id}:${item.node.label}:${item.node.meta}:${props.viewportWidth}:${props.viewportHeight}:${props.bottomClearancePx ?? ''}`
  const [measured, setMeasured] = useState<TipMeasure | null>(null)
  const active = measured?.key === measureKey ? measured : null
  const isScrollable = Boolean(active?.scrollable)

  useLayoutEffect(() => {
    const el = tipRef.current
    if (!el) {
      return
    }
    if (active?.width === undefined) {
      el.scrollTop = 0
    }
    const { width: rw, height: rh } = el.getBoundingClientRect()
    const scrollable = el.scrollHeight > el.clientHeight + 1
    const natH = scrollable ? Math.max(rh, el.scrollHeight + Math.max(0, rh - el.clientHeight)) : rh
    const width = Math.ceil(rw)
    const height = Math.ceil(natH)
    const next =
      width > 0 || height > 0 || scrollable ? { key: measureKey, width, height, scrollable } : null
    setMeasured((prev) =>
      prev?.key === next?.key &&
      prev?.width === next?.width &&
      prev?.height === next?.height &&
      prev?.scrollable === next?.scrollable
        ? prev
        : next
    )
  }, [measureKey, props.anchorX, props.anchorY, active?.width, active?.height, tipRef])

  // Handle wheel locally on the detail popover so scrolling details never reaches the canvas zoom listener.
  useEffect(() => {
    const el = tipRef.current
    if (!el) {
      return
    }
    const handleWheel = (event: WheelEvent): void => {
      event.stopPropagation()
      const maxScroll = el.scrollHeight - el.clientHeight
      if (maxScroll <= 0 || event.deltaY === 0) {
        return
      }
      const deltaPx =
        event.deltaMode === 1
          ? event.deltaY * 16
          : event.deltaMode === 2
            ? event.deltaY * el.clientHeight
            : event.deltaY
      const nextTop = Math.max(0, Math.min(maxScroll, el.scrollTop + deltaPx))
      if (nextTop !== el.scrollTop) {
        event.preventDefault()
        el.scrollTop = nextTop
      }
    }
    el.addEventListener('wheel', handleWheel, { passive: false })
    return () => el.removeEventListener('wheel', handleWheel)
  }, [tipRef])

  const pos = computeTreeTooltipPosition({
    anchorX: props.anchorX,
    anchorY: props.anchorY,
    viewportWidth: props.viewportWidth,
    viewportHeight: props.viewportHeight,
    tipWidth: active?.width,
    tipHeight: active?.height,
    bottomClearancePx: props.bottomClearancePx
  })
  const createdTime = formatTreeNodeCreatedAt(item.node.createdAt)

  return (
    <div
      ref={tipRef}
      role="region"
      tabIndex={isScrollable ? 0 : undefined}
      aria-label={item.node.label}
      className={cn('orca-cm-tree-tip', isScrollable && 'is-scrollable')}
      data-session-tree-tooltip="true"
      style={pos}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseEnter={props.onMouseEnter}
      onMouseLeave={props.onMouseLeave}
      onBlur={props.onBlur}
      onKeyDown={(event) => {
        if (scrollTreeTooltipByKey(tipRef.current, event.key)) {
          event.preventDefault()
          event.stopPropagation()
        }
      }}
    >
      <div className="orca-cm-tree-tip-title">{item.node.label}</div>
      <div className="orca-cm-tree-tip-meta">
        <span
          className="orca-cm-tree-tip-status"
          style={{ color: treeStatusColorVar(item.node.status) }}
        >
          <SessionTreeStatusIndicator status={item.node.status} />
          <span>{copy.statusLabels[item.node.status]}</span>
        </span>
        <span aria-hidden="true">·</span>
        <span>{copy.kindLabels[item.node.kind]}</span>
        {createdTime ? (
          <>
            <span aria-hidden="true">·</span>
            <span>
              {copy.treeCreatedPrefix} {createdTime}
            </span>
          </>
        ) : null}
      </div>
      <div className="orca-cm-tree-tip-foot">{formatTreeNodeHoverMeta(item.node, copy)}</div>
    </div>
  )
}

export function SessionTreeToolbar({
  toolbarRef,
  ...props
}: {
  toolbarRef?: RefObject<HTMLDivElement | null>
  viewportWidth: number
  scale: number
  hasCollapsedBranches: boolean
  canFoldSiblings: boolean
  copy: ChatMarginsCopy
  onFocusCurrent: () => void
  onFitView: () => void
  onToggleFoldSiblings: () => void
  onZoomOut: () => void
  onZoomIn: () => void
}): React.JSX.Element {
  const { copy, hasCollapsedBranches, canFoldSiblings } = props
  const compact = props.viewportWidth < TREE_TOOLBAR_COMPACT_WIDTH_PX
  const foldLabel = hasCollapsedBranches ? copy.treeExpandAll : copy.treeFoldSiblings

  return (
    <div
      ref={toolbarRef}
      className={cn('orca-cm-tree-bar', compact && 'is-compact')}
      data-session-tree-toolbar="true"
      data-toolbar-compact={compact ? 'true' : 'false'}
    >
      <div className="orca-cm-tree-bar-group">
        <button
          type="button"
          className={cn('orca-cm-tree-bar-btn', compact && 'is-icon')}
          data-tree-focus-btn="true"
          aria-label={copy.treeFocusCurrent}
          title={copy.treeFocusCurrent}
          onClick={props.onFocusCurrent}
        >
          <Crosshair size={11} strokeWidth={1.9} aria-hidden="true" />
          {compact ? null : <span>{copy.treeFocusCurrent}</span>}
        </button>
        <button
          type="button"
          className={cn('orca-cm-tree-bar-btn', compact && 'is-icon')}
          data-tree-fit-btn="true"
          aria-label={copy.treeFitView}
          title={copy.treeFitView}
          onClick={props.onFitView}
        >
          <Maximize size={11} strokeWidth={1.9} aria-hidden="true" />
          {compact ? null : <span>{copy.treeFitView}</span>}
        </button>
        {hasCollapsedBranches || canFoldSiblings ? (
          <button
            type="button"
            className={cn('orca-cm-tree-bar-btn', compact && 'is-icon')}
            data-tree-fold-siblings-btn="true"
            aria-label={foldLabel}
            title={foldLabel}
            onClick={props.onToggleFoldSiblings}
          >
            {compact ? (
              hasCollapsedBranches ? (
                <ChevronsUpDown size={11} strokeWidth={1.9} aria-hidden="true" />
              ) : (
                <ChevronsDownUp size={11} strokeWidth={1.9} aria-hidden="true" />
              )
            ) : (
              foldLabel
            )}
          </button>
        ) : null}
      </div>

      <div className="orca-cm-tree-bar-group">
        <button
          type="button"
          className="orca-cm-tree-bar-btn is-icon"
          data-tree-zoom-out-btn="true"
          aria-label={copy.treeZoomOut}
          title={copy.treeZoomOut}
          onClick={props.onZoomOut}
        >
          <Minus size={11} strokeWidth={2} aria-hidden="true" />
        </button>
        <span className="orca-cm-tree-zoom-readout" data-tree-zoom-readout="true">
          {Math.max(1, Math.round(props.scale * 100))}%
        </span>
        <button
          type="button"
          className="orca-cm-tree-bar-btn is-icon"
          data-tree-zoom-in-btn="true"
          aria-label={copy.treeZoomIn}
          title={copy.treeZoomIn}
          onClick={props.onZoomIn}
        >
          <Plus size={11} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}

export function SessionTreeEdges({
  edges,
  width,
  height
}: {
  edges: readonly PositionedTreeEdge[]
  width: number
  height: number
}): React.JSX.Element {
  const ordered = [
    ...edges.filter((edge) => !edge.isHighlighted),
    ...edges.filter((edge) => edge.isHighlighted)
  ]
  return (
    <svg
      className="orca-cm-tree-edges"
      width={width}
      height={height}
      data-session-tree-edges="true"
      aria-hidden="true"
    >
      {ordered.map((edge) => (
        <path
          key={edge.id}
          data-tree-edge={edge.isHighlighted ? 'active' : 'dim'}
          d={edge.pathD}
          fill="none"
          stroke={edge.isHighlighted ? 'var(--k-accent)' : 'var(--k-pencil)'}
          strokeWidth={edge.isHighlighted ? 1.8 : 1.25}
          strokeLinecap="round"
        />
      ))}
    </svg>
  )
}
