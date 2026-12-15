import React, { useRef, useState } from 'react'
import { ChevronDown, ChevronRight, PanelBottom, RotateCcw } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { CANVAS_DRAG_THRESHOLD_PX } from './global-canvas-constants'
import { GlobalCanvasStatusSymbol, visualStateLabel } from './GlobalCanvasStatusSymbol'
import type { CanvasPoint, CanvasSessionCardModel } from './global-canvas-ui-types'

export type GlobalCanvasTrayProps = {
  trayCards: readonly CanvasSessionCardModel[]
  onRestoreFromTray: (rowKey: string, dropPosition?: CanvasPoint) => void
  resolveDropWorldPoint: (clientX: number, clientY: number) => CanvasPoint | null
}

export const GlobalCanvasTray = React.memo(function GlobalCanvasTray({
  trayCards,
  onRestoreFromTray,
  resolveDropWorldPoint
}: GlobalCanvasTrayProps): React.JSX.Element | null {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(true)
  const [hoveredRowKey, setHoveredRowKey] = useState<string | null>(null)
  const dragOriginRef = useRef<{ rowKey: string; startX: number; startY: number } | null>(null)

  if (trayCards.length === 0) {
    return null
  }

  const hoveredCard = hoveredRowKey
    ? (trayCards.find((entry) => entry.rowKey === hoveredRowKey) ?? null)
    : null

  const handleChipPointerDown = (
    rowKey: string,
    event: React.PointerEvent<HTMLDivElement>
  ): void => {
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest('button'))) {
      return
    }
    event.stopPropagation()
    dragOriginRef.current = { rowKey, startX: event.clientX, startY: event.clientY }

    const handleUp = (upEvent: PointerEvent): void => {
      window.removeEventListener('pointerup', handleUp)
      window.removeEventListener('pointercancel', handleCancel)
      const origin = dragOriginRef.current
      dragOriginRef.current = null
      if (!origin) {
        return
      }
      const dist = Math.hypot(upEvent.clientX - origin.startX, upEvent.clientY - origin.startY)
      if (dist >= CANVAS_DRAG_THRESHOLD_PX * 3) {
        const dropPoint = resolveDropWorldPoint(upEvent.clientX, upEvent.clientY)
        onRestoreFromTray(origin.rowKey, dropPoint ?? undefined)
      }
    }
    const handleCancel = (): void => {
      window.removeEventListener('pointerup', handleUp)
      window.removeEventListener('pointercancel', handleCancel)
      dragOriginRef.current = null
    }
    window.addEventListener('pointerup', handleUp)
    window.addEventListener('pointercancel', handleCancel)
  }

  return (
    <section
      className="orca-gc-tray"
      aria-label={t('globalCanvas.trayAria', 'Canvas tray')}
      data-canvas-tray=""
    >
      {expanded && hoveredCard ? (
        <div className="orca-gc-tray-preview" data-tray-preview={hoveredCard.rowKey}>
          <div className="truncate text-xs font-semibold">{hoveredCard.title}</div>
          <div className="text-2xs text-muted-foreground">
            {`${hoveredCard.hostLabel} · ${hoveredCard.groupLabel} · ${visualStateLabel(hoveredCard.visualState, t)}`}
          </div>
          {hoveredCard.summaryPreview ? (
            <div className="mt-1 line-clamp-2 text-2xs text-muted-foreground">
              {hoveredCard.summaryPreview}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="orca-gc-tray-bar">
        <button
          type="button"
          className="orca-gc-tray-toggle"
          data-tray-toggle=""
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? (
            <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
          )}
          <PanelBottom className="size-3.5 shrink-0" aria-hidden="true" />
          <span>
            {t('globalCanvas.trayLabel', 'Canvas tray ({{count}})', {
              count: trayCards.length
            })}
          </span>
        </button>
        <span className="text-2xs text-muted-foreground">
          {t('globalCanvas.trayHint', 'Temporarily tucked · sidebar unchanged')}
        </span>
      </div>

      {expanded ? (
        <div className="orca-gc-tray-list" data-tray-list="">
          {trayCards.map((card) => (
            <div
              key={card.rowKey}
              className="orca-gc-tray-chip"
              data-tray-card={card.rowKey}
              onMouseEnter={() => setHoveredRowKey(card.rowKey)}
              onMouseLeave={() => setHoveredRowKey((cur) => (cur === card.rowKey ? null : cur))}
              onPointerDown={(event) => handleChipPointerDown(card.rowKey, event)}
            >
              <GlobalCanvasStatusSymbol state={card.visualState} />
              <span className="min-w-0 flex-1 truncate text-xs font-medium">{card.title}</span>
              <span className="orca-gc-host-chip">{card.hostLabel}</span>
              <button
                type="button"
                className="orca-gc-icon-btn"
                data-tray-restore={card.rowKey}
                aria-label={t('globalCanvas.restoreFromTray', 'Restore to canvas')}
                title={t('globalCanvas.restoreFromTray', 'Restore to canvas')}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => onRestoreFromTray(card.rowKey)}
              >
                <RotateCcw className="size-3" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  )
})
