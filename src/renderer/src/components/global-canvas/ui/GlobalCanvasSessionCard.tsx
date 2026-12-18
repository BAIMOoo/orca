import React from 'react'
import { Archive, ArrowUpRight, Bot, Check, Eye, Folder, PanelBottom } from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { formatCompactCardTime, shouldShowContextBadge } from './global-canvas-formatters'
import {
  GlobalCanvasStatusSymbol,
  visualStateClassName,
  visualStateLabel
} from './GlobalCanvasStatusSymbol'
import type {
  CanvasPoint,
  CanvasSessionCardModel,
  GlobalCanvasGroupingMode
} from './global-canvas-ui-types'

export type GlobalCanvasSessionCardProps = {
  card: CanvasSessionCardModel
  position: CanvasPoint
  dragOffset: CanvasPoint | null
  groupingMode: GlobalCanvasGroupingMode
  isSelected: boolean
  isDragging: boolean
  isArranging?: boolean
  isFocusPing: boolean
  focusPingToken?: string | null
  now: number
  shouldSuppressClick: () => boolean
  onPointerDownDrag: (rowKey: string, event: React.PointerEvent<HTMLDivElement>) => void
  onHoverCard: (rowKey: string | null) => void
  onOpenQuickPeek: (rowKey: string) => void
  onOpenFullConversation: (rowKey: string) => void
  onSettleCard: (rowKey: string) => void
  onTuckToTray: (rowKey: string) => void
}

export const GlobalCanvasSessionCard = React.memo(function GlobalCanvasSessionCard({
  card,
  position,
  dragOffset,
  groupingMode,
  isSelected,
  isDragging,
  isArranging = false,
  isFocusPing,
  focusPingToken = null,
  now,
  shouldSuppressClick,
  onPointerDownDrag,
  onHoverCard,
  onOpenQuickPeek,
  onOpenFullConversation,
  onSettleCard,
  onTuckToTray
}: GlobalCanvasSessionCardProps): React.JSX.Element {
  const t = useTranslate()
  const stateClass = visualStateClassName(card.visualState)
  const stateText = visualStateLabel(card.visualState, t)
  const timeText = formatCompactCardTime(card.lastActivityAt, now)
  const highContextPercent = shouldShowContextBadge(card.contextUsagePercent)
    ? Math.round(card.contextUsagePercent)
    : null
  const canSettleNow = card.canSettle && card.visualState !== 'settled'
  const translateX = position.x + (dragOffset?.x ?? 0)
  const translateY = position.y + (dragOffset?.y ?? 0)
  const previewText = card.summaryPreview || card.subtitle || ''
  const activePingToken = focusPingToken ?? (isFocusPing ? 'static' : null)
  const hasFocusPing = activePingToken !== null

  const cardStyle: React.CSSProperties = {
    transform: `translate3d(${translateX}px, ${translateY}px, 0)`,
    ...(card.customSize
      ? { width: card.customSize.width, minHeight: card.customSize.height }
      : undefined)
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          role="button"
          tabIndex={0}
          className={cn(
            'orca-gc-card',
            stateClass,
            card.visualState === 'working' && 'orca-fm-border-trail',
            isSelected && 'is-selected',
            isDragging && 'is-dragging',
            hasFocusPing && 'is-ping'
          )}
          data-arranging={isArranging && !isDragging ? 'true' : undefined}
          data-session-card={card.rowKey}
          data-card-state={card.visualState}
          data-focus-ping={hasFocusPing ? 'true' : undefined}
          data-focus-ping-token={activePingToken ?? undefined}
          aria-label={t('globalCanvas.cardAria', '{{title}}, {{state}}, {{host}}', {
            title: card.title,
            state: stateText,
            host: card.hostLabel
          })}
          style={cardStyle}
          onMouseEnter={() => onHoverCard(card.rowKey)}
          onMouseLeave={() => onHoverCard(null)}
          onPointerDown={(event) => {
            if (
              event.button !== 0 ||
              (event.target instanceof Element && event.target.closest('button'))
            ) {
              return
            }
            onPointerDownDrag(card.rowKey, event)
          }}
          onClick={(event) => {
            if (event.target instanceof Element && event.target.closest('button')) {
              return
            }
            if (shouldSuppressClick()) {
              return
            }
            onOpenQuickPeek(card.rowKey)
          }}
          onDoubleClick={(event) => {
            if (event.target instanceof Element && event.target.closest('button')) {
              return
            }
            onOpenFullConversation(card.rowKey)
          }}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) {
              return
            }
            if (event.key !== 'Enter' && event.key !== ' ') {
              return
            }
            if (isImeOwnedKeyboardEvent(event)) {
              return
            }
            event.preventDefault()
            if (event.key === 'Enter' && event.shiftKey) {
              onOpenFullConversation(card.rowKey)
              return
            }
            onOpenQuickPeek(card.rowKey)
          }}
        >
          {activePingToken ? (
            <span
              key={activePingToken}
              className="orca-gc-card-ping-ring"
              data-focus-ping-ring={activePingToken}
              aria-hidden="true"
            />
          ) : null}

          <div className="orca-gc-card-top">
            <span className={cn('orca-gc-state-pill', stateClass)}>
              <GlobalCanvasStatusSymbol state={card.visualState} />
              <span>{stateText}</span>
            </span>
            {timeText ? <span className="orca-gc-card-time">{timeText}</span> : null}
          </div>

          <div className="orca-gc-card-title">{card.title}</div>

          {previewText ? <div className="orca-gc-card-summary">{previewText}</div> : null}

          <div className="orca-gc-card-foot">
            <div className="orca-gc-card-tags">
              <span className="orca-gc-card-group-tag" title={card.groupLabel}>
                {card.groupKind === 'bot' ? (
                  <Bot className="size-3 shrink-0" aria-hidden="true" />
                ) : (
                  <Folder className="size-3 shrink-0" aria-hidden="true" />
                )}
                <span className="min-w-0 truncate">{card.groupLabel}</span>
              </span>
              {groupingMode === 'project' ? (
                <span className="orca-gc-host-chip" title={card.hostLabel}>
                  {card.hostLabel}
                </span>
              ) : null}
            </div>

            {highContextPercent !== null ? (
              <span
                className="orca-gc-ctx-badge"
                data-ctx-badge=""
                title={t('globalCanvas.highContextHint', 'High context usage')}
              >
                {t('globalCanvas.contextUsage', 'Ctx {{percent}}%', {
                  percent: highContextPercent
                })}
              </span>
            ) : null}

            <div className="orca-gc-card-actions">
              <button
                type="button"
                className="orca-gc-icon-btn"
                data-card-peek-btn={card.rowKey}
                aria-label={t('globalCanvas.quickPeekAction', 'Quick Peek')}
                title={t('globalCanvas.quickPeekAction', 'Quick Peek')}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation()
                  onOpenQuickPeek(card.rowKey)
                }}
              >
                <Eye className="size-3.5" aria-hidden="true" />
              </button>
              {canSettleNow ? (
                <button
                  type="button"
                  className="orca-gc-icon-btn is-settle"
                  data-card-settle-btn={card.rowKey}
                  aria-label={t('globalCanvas.markAsSettled', 'Mark as settled')}
                  title={t('globalCanvas.markAsSettled', 'Mark as settled')}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.stopPropagation()
                    onSettleCard(card.rowKey)
                  }}
                >
                  <Check className="size-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </ContextMenuTrigger>

      <ContextMenuContent className="w-48">
        <ContextMenuItem onSelect={() => onTuckToTray(card.rowKey)}>
          <PanelBottom className="size-3.5" aria-hidden="true" />
          {t('globalCanvas.tuckToTray', 'Tuck to tray')}
        </ContextMenuItem>
        {canSettleNow ? (
          <ContextMenuItem onSelect={() => onSettleCard(card.rowKey)}>
            <Archive className="size-3.5" aria-hidden="true" />
            {t('globalCanvas.markAsSettled', 'Mark as settled')}
          </ContextMenuItem>
        ) : null}
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => onOpenFullConversation(card.rowKey)}>
          <ArrowUpRight className="size-3.5" aria-hidden="true" />
          {t('globalCanvas.openFullConversation', 'Open full conversation')}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
})
