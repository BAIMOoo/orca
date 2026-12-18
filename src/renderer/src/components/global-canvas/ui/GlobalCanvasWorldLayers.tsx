import React from 'react'
import { Bot, Folder } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { GlobalCanvasEdgesLayer } from './GlobalCanvasEdgesLayer'
import { GlobalCanvasHostHub } from './GlobalCanvasHostHub'
import { GlobalCanvasNoteCard } from './GlobalCanvasNoteCard'
import { GlobalCanvasSessionCard } from './GlobalCanvasSessionCard'
import type {
  CanvasActiveDragPreview,
  CanvasHostHubModel,
  CanvasLineageEdgeModel,
  CanvasNoteUpdatePatch,
  CanvasPoint,
  CanvasProjectFrameModel,
  CanvasSessionCardModel,
  CanvasViewport,
  GlobalCanvasGroupingMode,
  GlobalCanvasNoteRecord
} from './global-canvas-ui-types'
import {
  resolveCardPosition,
  resolveHostPosition,
  type CanvasNodeSize
} from './global-canvas-viewport-math'

export type CanvasRadarPingState = {
  rowKey: string
  token: string
}

export type GlobalCanvasWorldLayersProps = {
  worldRef?: React.RefObject<HTMLDivElement | null>
  hubs: readonly CanvasHostHubModel[]
  visibleCards: readonly CanvasSessionCardModel[]
  hostPositions: Readonly<Record<string, CanvasPoint>>
  cardPositions: Readonly<Record<string, CanvasPoint>>
  projectFrames: readonly CanvasProjectFrameModel[]
  edges: readonly CanvasLineageEdgeModel[]
  notes: readonly GlobalCanvasNoteRecord[]
  groupingMode: GlobalCanvasGroupingMode
  viewport: CanvasViewport
  overviewMode: boolean
  isViewportAnimating?: boolean
  isArranging?: boolean
  measuredCardSizes?: Readonly<Record<string, CanvasNodeSize>>
  measuredHostSizes?: Readonly<Record<string, CanvasNodeSize>>
  dragPreview: CanvasActiveDragPreview | null
  selectedRowKey: string | null
  highlightedRowKey: string | null
  radarPing: CanvasRadarPingState | null
  now: number
  shouldSuppressClick: () => boolean
  onHubPointerDown: (hostId: string, event: React.PointerEvent<HTMLDivElement>) => void
  onCardPointerDown: (rowKey: string, event: React.PointerEvent<HTMLDivElement>) => void
  onNotePointerDown: (noteId: string, event: React.PointerEvent<HTMLDivElement>) => void
  onOpenHostDetails: (hostId: string) => void
  onHoverCard: (rowKey: string | null) => void
  onOpenQuickPeek: (rowKey: string) => void
  onOpenFullConversation: (rowKey: string) => void
  onSettleCard: (rowKey: string) => void
  onTuckToTray: (rowKey: string) => void
  onUpdateNote: (noteId: string, patch: CanvasNoteUpdatePatch) => void
  onDeleteNote: (noteId: string) => void
}

export const GlobalCanvasWorldLayers = React.memo(function GlobalCanvasWorldLayers({
  worldRef,
  hubs,
  visibleCards,
  hostPositions,
  cardPositions,
  projectFrames,
  edges,
  notes,
  groupingMode,
  viewport,
  overviewMode,
  isViewportAnimating = false,
  isArranging = false,
  measuredCardSizes,
  measuredHostSizes,
  dragPreview,
  selectedRowKey,
  highlightedRowKey,
  radarPing,
  now,
  shouldSuppressClick,
  onHubPointerDown,
  onCardPointerDown,
  onNotePointerDown,
  onOpenHostDetails,
  onHoverCard,
  onOpenQuickPeek,
  onOpenFullConversation,
  onSettleCard,
  onTuckToTray,
  onUpdateNote,
  onDeleteNote
}: GlobalCanvasWorldLayersProps): React.JSX.Element {
  const hubElements: React.JSX.Element[] = []
  for (let index = 0; index < hubs.length; index += 1) {
    const hub = hubs[index]!
    const position = resolveHostPosition(hub.hostId, hostPositions, index)
    const isHubDragging = dragPreview?.kind === 'host' && dragPreview.id === hub.hostId
    const offset: CanvasPoint | null = isHubDragging
      ? { x: dragPreview.dx, y: dragPreview.dy }
      : null
    hubElements.push(
      <GlobalCanvasHostHub
        key={hub.hostId}
        host={hub}
        position={position}
        dragOffset={offset}
        isDragging={isHubDragging}
        isArranging={isArranging}
        onPointerDownDrag={onHubPointerDown}
        onOpenDetails={onOpenHostDetails}
      />
    )
  }

  return (
    <div
      ref={worldRef}
      className={cn(
        'orca-gc-world',
        overviewMode && 'is-overview',
        isViewportAnimating && 'is-viewport-animating'
      )}
      data-canvas-world=""
      data-viewport-animating={isViewportAnimating ? 'true' : 'false'}
      style={{
        transform: `translate3d(${viewport.panX}px, ${viewport.panY}px, 0) scale(${viewport.zoom})`
      }}
    >
      <GlobalCanvasEdgesLayer
        hubs={hubs}
        visibleCards={visibleCards}
        hostPositions={hostPositions}
        cardPositions={cardPositions}
        edges={edges}
        groupingMode={groupingMode}
        isArranging={isArranging}
        dragPreview={dragPreview}
        highlightedRowKey={highlightedRowKey}
        measuredCardSizes={measuredCardSizes}
        measuredHostSizes={measuredHostSizes}
      />

      {groupingMode === 'project'
        ? projectFrames.map((frame) => (
            <div
              key={frame.groupKey}
              className="orca-gc-project-frame"
              data-project-frame={frame.groupKey}
              style={{
                transform: `translate3d(${frame.x}px, ${frame.y}px, 0)`,
                width: frame.width,
                height: frame.height
              }}
            >
              <div className="orca-gc-project-frame-label">
                <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                  {frame.kind === 'bot' ? (
                    <Bot className="size-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <Folder className="size-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate">{frame.label}</span>
                </span>
                <span className="shrink-0 tabular-nums">{frame.sessionCount}</span>
              </div>
            </div>
          ))
        : null}

      {hubElements}

      {visibleCards.map((card, index) => {
        const position = resolveCardPosition(card, cardPositions, index)
        const isCardDragging = dragPreview?.kind === 'card' && dragPreview.id === card.rowKey
        const isColumnDragging =
          groupingMode === 'host' && dragPreview?.kind === 'host' && dragPreview.id === card.hostId
        const offset: CanvasPoint | null =
          isCardDragging || isColumnDragging ? { x: dragPreview.dx, y: dragPreview.dy } : null
        const focusPingToken = radarPing?.rowKey === card.rowKey ? radarPing.token : null

        return (
          <GlobalCanvasSessionCard
            key={card.rowKey}
            card={card}
            position={position}
            dragOffset={offset}
            groupingMode={groupingMode}
            isSelected={selectedRowKey === card.rowKey}
            isDragging={isCardDragging || isColumnDragging}
            isArranging={isArranging}
            isFocusPing={focusPingToken !== null}
            focusPingToken={focusPingToken}
            now={now}
            shouldSuppressClick={shouldSuppressClick}
            onPointerDownDrag={onCardPointerDown}
            onHoverCard={onHoverCard}
            onOpenQuickPeek={onOpenQuickPeek}
            onOpenFullConversation={onOpenFullConversation}
            onSettleCard={onSettleCard}
            onTuckToTray={onTuckToTray}
          />
        )
      })}

      {notes.map((note) => {
        const isNoteDragging = dragPreview?.kind === 'note' && dragPreview.id === note.id
        const offset: CanvasPoint | null = isNoteDragging
          ? { x: dragPreview.dx, y: dragPreview.dy }
          : null
        return (
          <GlobalCanvasNoteCard
            key={note.id}
            note={note}
            dragOffset={offset}
            isDragging={isNoteDragging}
            isOverview={overviewMode}
            onPointerDownDrag={onNotePointerDown}
            onUpdateNote={onUpdateNote}
            onDeleteNote={onDeleteNote}
          />
        )
      })}
    </div>
  )
})
