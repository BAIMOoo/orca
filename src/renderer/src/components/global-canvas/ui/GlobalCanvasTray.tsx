import React, { useEffect, useRef, useState } from 'react'
import { ChevronDown, PanelBottom, RotateCcw } from 'lucide-react'
import { ForkCollapse } from '@/components/fork-motion/ForkCollapse'
import { useCanvasPresence } from './use-canvas-presence'
import { useTranslate } from '@/i18n/use-translate'
import {
  CANVAS_DRAG_THRESHOLD_PX,
  CANVAS_OVERLAY_MARGIN,
  CANVAS_PEEK_DRAWER_WIDTH
} from './global-canvas-constants'
import { GlobalCanvasStatusSymbol, visualStateLabel } from './GlobalCanvasStatusSymbol'
import type { CanvasPoint, CanvasSessionCardModel } from './global-canvas-ui-types'

export type GlobalCanvasTrayProps = {
  trayCards: readonly CanvasSessionCardModel[]
  onRestoreFromTray: (rowKey: string, dropPosition?: CanvasPoint) => void
  resolveDropWorldPoint: (clientX: number, clientY: number) => CanvasPoint | null
}

function resolvePointerId(event: { pointerId?: number }): number {
  return typeof event.pointerId === 'number' ? event.pointerId : 0
}

const BLOCKING_STAGE_OVERLAY_SELECTOR = '.orca-gc-peek:not([inert]), .orca-gc-popover:not([inert])'
const BLOCKING_MENU_SELECTOR =
  '[role="menu"], [data-radix-menu-content], [data-slot="context-menu-content"]'
const NON_TRAY_OVERLAY_SELECTOR = `${BLOCKING_STAGE_OVERLAY_SELECTOR}, ${BLOCKING_MENU_SELECTOR}`
const ALL_BLOCKING_OVERLAY_SELECTOR = `.orca-gc-tray, ${NON_TRAY_OVERLAY_SELECTOR}`
const PEEK_RAISED_BOTTOM_OFFSET = 66

function isPointInsideRect(clientX: number, clientY: number, rect: DOMRect | undefined): boolean {
  if (!rect || rect.width <= 0 || rect.height <= 0) {
    return false
  }
  return (
    clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom
  )
}

function isPointInsideBlockingOverlay(
  clientX: number,
  clientY: number,
  target: EventTarget | null,
  trayEl: HTMLElement | null
): boolean {
  if (isPointInsideRect(clientX, clientY, trayEl?.getBoundingClientRect())) {
    return true
  }
  if (
    typeof document.elementsFromPoint === 'function' &&
    document
      .elementsFromPoint(clientX, clientY)
      .some((el) => Boolean(el.closest(ALL_BLOCKING_OVERLAY_SELECTOR)))
  ) {
    return true
  }
  for (const menu of document.querySelectorAll<HTMLElement>(BLOCKING_MENU_SELECTOR)) {
    if (isPointInsideRect(clientX, clientY, menu.getBoundingClientRect())) {
      return true
    }
  }
  const targetOverlay =
    target instanceof Element ? target.closest<HTMLElement>(NON_TRAY_OVERLAY_SELECTOR) : null
  if (targetOverlay) {
    const targetRect = targetOverlay.getBoundingClientRect()
    if (
      targetRect.width <= 0 ||
      targetRect.height <= 0 ||
      isPointInsideRect(clientX, clientY, targetRect)
    ) {
      return true
    }
  }
  const stageEl = trayEl?.closest<HTMLElement>('[data-canvas-stage]')
  if (!stageEl) {
    return false
  }
  const stageRect = stageEl.getBoundingClientRect()
  for (const overlay of stageEl.querySelectorAll<HTMLElement>(BLOCKING_STAGE_OVERLAY_SELECTOR)) {
    const overlayRect = overlay.getBoundingClientRect()
    if (overlayRect.width > 0 && overlayRect.height > 0) {
      if (isPointInsideRect(clientX, clientY, overlayRect)) {
        return true
      }
      continue
    }
    if (overlay.classList.contains('orca-gc-peek') && stageRect.width > 0 && stageRect.height > 0) {
      const drawerWidth = Math.min(
        CANVAS_PEEK_DRAWER_WIDTH,
        Math.max(0, stageRect.width - CANVAS_OVERLAY_MARGIN * 2)
      )
      const right = stageRect.right - CANVAS_OVERLAY_MARGIN
      const left = right - drawerWidth
      const top = stageRect.top + CANVAS_OVERLAY_MARGIN
      const bottom =
        stageRect.bottom -
        (overlay.classList.contains('is-raised')
          ? PEEK_RAISED_BOTTOM_OFFSET
          : CANVAS_OVERLAY_MARGIN)
      if (clientX >= left && clientX <= right && clientY >= top && clientY <= bottom) {
        return true
      }
    }
  }
  return false
}

export const GlobalCanvasTray = React.memo(function GlobalCanvasTray({
  trayCards,
  onRestoreFromTray,
  resolveDropWorldPoint
}: GlobalCanvasTrayProps): React.JSX.Element | null {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(true)
  const [hoveredRowKey, setHoveredRowKey] = useState<string | null>(null)
  const trayRef = useRef<HTMLElement | null>(null)
  const dragOriginRef = useRef<{
    rowKey: string
    pointerId: number
    startX: number
    startY: number
  } | null>(null)
  const cleanupDragRef = useRef<(() => void) | null>(null)
  const callbacksRef = useRef({ onRestoreFromTray, resolveDropWorldPoint })

  useEffect(() => {
    callbacksRef.current = { onRestoreFromTray, resolveDropWorldPoint }
  }, [onRestoreFromTray, resolveDropWorldPoint])

  useEffect(() => {
    if (trayCards.length === 0) {
      cleanupDragRef.current?.()
    }
  }, [trayCards.length])

  useEffect(
    () => () => {
      cleanupDragRef.current?.()
    },
    []
  )

  const hoveredCard = hoveredRowKey
    ? (trayCards.find((entry) => entry.rowKey === hoveredRowKey) ?? null)
    : null

  const preview = useCanvasPresence(expanded ? hoveredCard : null)
  if (trayCards.length === 0) {
    return null
  }
  const previewCard = preview.value

  const handleChipPointerDown = (
    rowKey: string,
    event: React.PointerEvent<HTMLDivElement>
  ): void => {
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest('button'))) {
      return
    }
    event.stopPropagation()
    const pointerId = resolvePointerId(event)
    if (dragOriginRef.current !== null && dragOriginRef.current.pointerId !== pointerId) {
      return
    }
    cleanupDragRef.current?.()
    dragOriginRef.current = { rowKey, pointerId, startX: event.clientX, startY: event.clientY }

    const detach = (): void => {
      window.removeEventListener('pointerup', handleUp)
      window.removeEventListener('pointercancel', handleCancel)
      cleanupDragRef.current = null
      dragOriginRef.current = null
    }

    const handleUp = (upEvent: PointerEvent): void => {
      const origin = dragOriginRef.current
      if (!origin || resolvePointerId(upEvent) !== origin.pointerId) {
        return
      }
      detach()
      const dist = Math.hypot(upEvent.clientX - origin.startX, upEvent.clientY - origin.startY)
      if (dist < CANVAS_DRAG_THRESHOLD_PX * 3) {
        return
      }
      if (
        isPointInsideBlockingOverlay(
          upEvent.clientX,
          upEvent.clientY,
          upEvent.target,
          trayRef.current
        )
      ) {
        return
      }
      const dropPoint = callbacksRef.current.resolveDropWorldPoint(upEvent.clientX, upEvent.clientY)
      if (!dropPoint) {
        return
      }
      callbacksRef.current.onRestoreFromTray(origin.rowKey, dropPoint)
    }

    const handleCancel = (cancelEvent: PointerEvent): void => {
      const origin = dragOriginRef.current
      if (!origin || resolvePointerId(cancelEvent) !== origin.pointerId) {
        return
      }
      detach()
    }

    cleanupDragRef.current = detach
    window.addEventListener('pointerup', handleUp)
    window.addEventListener('pointercancel', handleCancel)
  }

  return (
    <section
      ref={trayRef}
      className="orca-gc-tray"
      aria-label={t('globalCanvas.trayAria', 'Canvas tray')}
      data-canvas-tray=""
    >
      {previewCard ? (
        <div
          className="orca-gc-tray-preview orca-fm-popover"
          data-tray-preview={preview.state !== 'exiting' ? previewCard.rowKey : undefined}
          data-fm-state={preview.state}
          inert={preview.state === 'exiting'}
          aria-hidden={preview.state === 'exiting'}
          onAnimationEnd={preview.onAnimationEnd}
        >
          <div className="truncate text-xs font-semibold">{previewCard.title}</div>
          <div className="text-2xs text-muted-foreground">
            {`${previewCard.hostLabel} · ${previewCard.groupLabel} · ${visualStateLabel(previewCard.visualState, t)}`}
          </div>
          {previewCard.summaryPreview ? (
            <div className="mt-1 line-clamp-2 text-2xs text-muted-foreground">
              {previewCard.summaryPreview}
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
          <ChevronDown className="orca-gc-tray-chevron size-3.5 shrink-0" aria-hidden="true" />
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

      <ForkCollapse open={expanded}>
        <div className="orca-gc-tray-list" data-tray-list={expanded ? '' : undefined}>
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
      </ForkCollapse>
    </section>
  )
})
