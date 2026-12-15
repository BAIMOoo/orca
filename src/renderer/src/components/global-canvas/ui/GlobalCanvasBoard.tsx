import React, { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { GlobalCanvasHostDetailPopover } from './GlobalCanvasHostDetailPopover'
import { GlobalCanvasQuickPeekDrawer } from './GlobalCanvasQuickPeekDrawer'
import { GlobalCanvasToolbar } from './GlobalCanvasToolbar'
import { GlobalCanvasTray } from './GlobalCanvasTray'
import { GlobalCanvasWorldLayers } from './GlobalCanvasWorldLayers'
import type { CanvasSessionCardModel, GlobalCanvasBoardProps } from './global-canvas-ui-types'
import {
  computeNoteSpawnPosition,
  computeWorldBounds,
  isOverviewLod,
  resolveCardPosition,
  resolveCardSize,
  resolveHostPosition
} from './global-canvas-viewport-math'
import { useCanvasBoardControllers } from './use-canvas-board-controllers'
import { measureLiveCardWorldSize, useCanvasNodeSizes } from './use-canvas-node-sizes'
import { useCanvasViewportInteraction } from './use-canvas-viewport-interaction'
import './global-canvas-theme.css'
import './global-canvas-components.css'

const INTERACTIVE_OVERLAY_SELECTOR =
  '.orca-gc-card, .orca-gc-hub, .orca-gc-note, .orca-gc-popover, .orca-gc-peek, .orca-gc-tray, [role="menu"], [data-radix-menu-content], [data-slot="context-menu-content"], [data-radix-popper-content-wrapper]'
const EMPTY_LAYOUT = { cardPositions: {}, projectFrames: [] }

export function GlobalCanvasBoard({
  hosts,
  cards,
  cardPositions: initialCardPositions = EMPTY_LAYOUT.cardPositions,
  resolveLayout,
  hostPositions,
  projectFrames: initialProjectFrames = EMPTY_LAYOUT.projectFrames,
  edges,
  notes,
  trayCards,
  groupingMode,
  scopeFilter,
  viewport,
  canUndoArrange,
  quickPeek,
  focusJumpRequest,
  onChangeGroupingMode,
  onChangeScopeFilter,
  onCommitViewport,
  onCommitCardPosition,
  onCommitHostColumnMove,
  onArrange,
  onUndoArrange,
  onOpenQuickPeek,
  onCloseQuickPeek,
  onOpenFullConversation,
  onSettleCard,
  onTuckToTray,
  onRestoreFromTray,
  onCreateNote,
  onUpdateNote,
  onDeleteNote,
  onCommitNotePosition,
  onCloseCanvas,
  onConsumeFocusJump
}: GlobalCanvasBoardProps): React.JSX.Element {
  const t = useTranslate()
  const stageRef = useRef<HTMLDivElement | null>(null)
  const worldRef = useRef<HTMLDivElement | null>(null)
  const [detailHostId, setDetailHostId] = useState<string | null>(null)
  const [hoveredRowKey, setHoveredRowKey] = useState<string | null>(null)
  const attentionCursorRef = useRef(0)
  const [renderTimestamp] = useState(() => Date.now())

  const {
    effectiveViewport,
    dragPreview,
    isPanning,
    isViewportAnimating,
    shouldSuppressClick,
    flushPendingWheel,
    startPanDrag,
    startItemDrag,
    zoomByDirection,
    resetZoom,
    fitBounds,
    focusRect,
    resolveDropWorldPoint
  } = useCanvasViewportInteraction({
    stageRef,
    viewport,
    onCommitViewport,
    onCommitCardPosition,
    onCommitHostColumnMove,
    onCommitNotePosition
  })

  const visibleCards = useMemo(() => cards.filter((card) => !card.tuckedInTray), [cards])
  const overviewMode = isOverviewLod(effectiveViewport.zoom)

  const { current: measuredSizes, detailed } = useCanvasNodeSizes({
    worldRef,
    visibleCards,
    hubs: hosts,
    overviewMode,
    zoom: effectiveViewport.zoom
  })
  const { cardPositions, projectFrames } = useMemo(
    () =>
      resolveLayout?.(detailed) ?? {
        cardPositions: initialCardPositions,
        projectFrames: initialProjectFrames
      },
    [resolveLayout, detailed, initialCardPositions, initialProjectFrames]
  )

  const attentionQueue = useMemo(() => {
    const needsYou: CanvasSessionCardModel[] = []
    const failed: CanvasSessionCardModel[] = []
    for (const card of visibleCards) {
      if (card.visualState === 'needs_you') {
        needsYou.push(card)
      } else if (card.visualState === 'failed') {
        failed.push(card)
      }
    }
    return [...needsYou, ...failed]
  }, [visibleCards])

  const cardByRowKey = useMemo(() => {
    const map = new Map<string, CanvasSessionCardModel>()
    for (const card of cards) {
      map.set(card.rowKey, card)
    }
    for (const card of trayCards) {
      if (!map.has(card.rowKey)) {
        map.set(card.rowKey, card)
      }
    }
    return map
  }, [cards, trayCards])

  const resolveTargetCardSize = useCallback(
    (card: CanvasSessionCardModel) =>
      measureLiveCardWorldSize(worldRef.current, card.rowKey, effectiveViewport.zoom) ??
      resolveCardSize(card, measuredSizes.cards),
    [effectiveViewport.zoom, measuredSizes.cards]
  )

  const closeDetailHost = useCallback(() => setDetailHostId(null), [])
  const { radarPing, triggerRadarPing } = useCanvasBoardControllers({
    visibleCards,
    cardPositions,
    resolveTargetCardSize,
    focusJumpRequest,
    hasDetailHost: detailHostId !== null,
    hasQuickPeek: quickPeek !== null,
    focusRect,
    onConsumeFocusJump,
    onCloseDetailHost: closeDetailHost,
    onCloseQuickPeek,
    onCloseCanvas
  })

  const detailHost = detailHostId
    ? (hosts.find((entry) => entry.hostId === detailHostId) ?? null)
    : null
  const peekCard = quickPeek ? (cardByRowKey.get(quickPeek.rowKey) ?? null) : null
  const highlightedRowKey = hoveredRowKey ?? quickPeek?.rowKey ?? null

  const handleJumpNextAttention = useCallback(() => {
    if (attentionQueue.length === 0) {
      return
    }
    const target = attentionQueue[attentionCursorRef.current % attentionQueue.length]!
    attentionCursorRef.current += 1
    const cardIndex = visibleCards.findIndex((entry) => entry.rowKey === target.rowKey)
    if (cardIndex !== -1) {
      focusRect(
        resolveCardPosition(target, cardPositions, cardIndex),
        resolveTargetCardSize(target),
        { avoidQuickPeek: true }
      )
    }
    triggerRadarPing(target.rowKey)
    onOpenQuickPeek(target.rowKey)
  }, [
    attentionQueue,
    visibleCards,
    cardPositions,
    resolveTargetCardSize,
    focusRect,
    triggerRadarPing,
    onOpenQuickPeek
  ])

  const handleFitView = useCallback(() => {
    const bounds = computeWorldBounds({
      hosts,
      cards: visibleCards,
      hostPositions,
      cardPositions,
      projectFrames: groupingMode === 'project' ? projectFrames : [],
      notes,
      measuredCardSizes: measuredSizes.cards,
      measuredHostSizes: measuredSizes.hubs
    })
    fitBounds(bounds, { avoidQuickPeek: quickPeek !== null })
  }, [
    hosts,
    visibleCards,
    hostPositions,
    cardPositions,
    groupingMode,
    projectFrames,
    notes,
    measuredSizes.cards,
    measuredSizes.hubs,
    quickPeek,
    fitBounds
  ])

  const handleAddNote = useCallback(() => {
    const rect = stageRef.current?.getBoundingClientRect()
    const pos = computeNoteSpawnPosition(
      effectiveViewport,
      rect?.width ?? 960,
      rect?.height ?? 640,
      notes.length
    )
    onCreateNote(pos)
  }, [effectiveViewport, notes.length, onCreateNote])

  const handleCardPointerDown = useCallback(
    (rowKey: string, event: React.PointerEvent<HTMLDivElement>) => {
      const idx = visibleCards.findIndex((entry) => entry.rowKey === rowKey)
      if (idx === -1) {
        return
      }
      startItemDrag(
        'card',
        rowKey,
        resolveCardPosition(visibleCards[idx]!, cardPositions, idx),
        event
      )
    },
    [visibleCards, cardPositions, startItemDrag]
  )

  const handleHubPointerDown = useCallback(
    (hostId: string, event: React.PointerEvent<HTMLDivElement>) => {
      const idx = hosts.findIndex((entry) => entry.hostId === hostId)
      if (idx === -1 || groupingMode !== 'host') {
        return
      }
      startItemDrag('host', hostId, resolveHostPosition(hostId, hostPositions, idx), event)
    },
    [groupingMode, hosts, hostPositions, startItemDrag]
  )

  const handleNotePointerDown = useCallback(
    (noteId: string, event: React.PointerEvent<HTMLDivElement>) => {
      const target = notes.find((entry) => entry.id === noteId)
      if (!target) {
        return
      }
      startItemDrag('note', noteId, { x: target.x, y: target.y }, event)
    },
    [notes, startItemDrag]
  )

  const handleStagePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const target = event.target
      // Reject portaled overlays (e.g. Radix context menu in document.body) and stage overlays.
      if (!(target instanceof Node) || !stageRef.current?.contains(target)) {
        return
      }
      if (target instanceof Element && target.closest(INTERACTIVE_OVERLAY_SELECTOR)) {
        flushPendingWheel()
        return
      }
      startPanDrag(event)
    },
    [flushPendingWheel, startPanDrag]
  )

  const hasTray = trayCards.length > 0

  return (
    <div
      className="orca-gc-root"
      data-global-canvas-board=""
      data-grouping-mode={groupingMode}
      data-scope-filter={scopeFilter}
      data-overview-lod={overviewMode ? 'true' : 'false'}
    >
      <GlobalCanvasToolbar
        groupingMode={groupingMode}
        scopeFilter={scopeFilter}
        zoom={effectiveViewport.zoom}
        isOverview={overviewMode}
        attentionCount={attentionQueue.length}
        canUndoArrange={canUndoArrange}
        onChangeGroupingMode={onChangeGroupingMode}
        onChangeScopeFilter={onChangeScopeFilter}
        onJumpNextAttention={handleJumpNextAttention}
        onAddNote={handleAddNote}
        onArrange={onArrange}
        onUndoArrange={onUndoArrange}
        onZoomOut={() => zoomByDirection('out')}
        onZoomReset={resetZoom}
        onZoomIn={() => zoomByDirection('in')}
        onFitView={handleFitView}
        onCloseCanvas={onCloseCanvas}
      />

      <div
        ref={stageRef}
        className={cn('orca-gc-stage', isPanning && 'is-panning')}
        data-canvas-stage=""
        onPointerDown={handleStagePointerDown}
      >
        <GlobalCanvasWorldLayers
          worldRef={worldRef}
          hubs={hosts}
          visibleCards={visibleCards}
          hostPositions={hostPositions}
          cardPositions={cardPositions}
          projectFrames={projectFrames}
          edges={edges}
          notes={notes}
          groupingMode={groupingMode}
          viewport={effectiveViewport}
          overviewMode={overviewMode}
          isViewportAnimating={isViewportAnimating}
          measuredCardSizes={measuredSizes.cards}
          measuredHostSizes={measuredSizes.hubs}
          dragPreview={dragPreview}
          selectedRowKey={quickPeek?.rowKey ?? null}
          highlightedRowKey={highlightedRowKey}
          radarPing={radarPing}
          now={renderTimestamp}
          shouldSuppressClick={shouldSuppressClick}
          onHubPointerDown={handleHubPointerDown}
          onCardPointerDown={handleCardPointerDown}
          onNotePointerDown={handleNotePointerDown}
          onOpenHostDetails={setDetailHostId}
          onHoverCard={setHoveredRowKey}
          onOpenQuickPeek={onOpenQuickPeek}
          onOpenFullConversation={onOpenFullConversation}
          onSettleCard={onSettleCard}
          onTuckToTray={onTuckToTray}
          onUpdateNote={onUpdateNote}
          onDeleteNote={onDeleteNote}
        />

        {visibleCards.length === 0 && notes.length === 0 ? (
          <div className="orca-gc-empty-stage" data-canvas-empty="">
            {t(
              'globalCanvas.emptyStage',
              'No sessions in this scope. Switch scope above or add a note.'
            )}
          </div>
        ) : null}

        <div className={cn('orca-gc-legend', hasTray && 'is-raised')} aria-hidden="true">
          <span className="orca-gc-legend-item">
            <span className="orca-gc-line-solid" />
            <span>{t('globalCanvas.legendSameHost', 'Same-host link')}</span>
          </span>
          <span className="orca-gc-legend-item">
            <span className="orca-gc-line-dashed" />
            <span>{t('globalCanvas.legendCrossHost', 'Cross-host dispatch')}</span>
          </span>
          <span>{t('globalCanvas.legendHint', 'Drag canvas to pan · Scroll to zoom')}</span>
        </div>

        {detailHost ? (
          <GlobalCanvasHostDetailPopover host={detailHost} onClose={closeDetailHost} />
        ) : null}

        {quickPeek ? (
          <GlobalCanvasQuickPeekDrawer
            quickPeek={quickPeek}
            card={peekCard}
            now={renderTimestamp}
            hasTray={hasTray}
            onClose={onCloseQuickPeek}
            onSettle={onSettleCard}
            onOpenFullConversation={onOpenFullConversation}
          />
        ) : null}

        <GlobalCanvasTray
          trayCards={trayCards}
          onRestoreFromTray={onRestoreFromTray}
          resolveDropWorldPoint={resolveDropWorldPoint}
        />
      </div>
    </div>
  )
}
