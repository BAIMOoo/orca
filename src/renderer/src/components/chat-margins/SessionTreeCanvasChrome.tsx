import {
  useEffect,
  useLayoutEffect,
  useState,
  type FocusEvent,
  type MouseEvent,
  type RefObject
} from 'react'
import { ChevronsDownUp, ChevronsUpDown, Crosshair, Maximize, Minus, Plus } from 'lucide-react'
import type { useForkPresence } from '@/components/fork-motion/use-fork-presence'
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

type TipMeasure = { key: string; width: number; height: number; scrollable: boolean }

export function SessionTreeTooltip({
  tipRef,
  presence,
  ...props
}: {
  tipRef: RefObject<HTMLDivElement | null>
  presence: ReturnType<typeof useForkPresence>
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
      className={cn('orca-cm-tree-tip orca-fm-popover', isScrollable && 'is-scrollable')}
      data-fm-state={presence.state}
      inert={presence.state === 'exiting'}
      aria-hidden={presence.state === 'exiting'}
      onAnimationEnd={presence.onAnimationEnd}
      data-session-tree-tooltip={presence.state !== 'exiting' ? 'true' : undefined}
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
