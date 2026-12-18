import { useCanvasPresence } from './use-canvas-presence'
import React, { useMemo } from 'react'
import { ArrowUpRight, Check, X } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { formatCompactCardTime, shouldShowContextBadge } from './global-canvas-formatters'
import {
  GlobalCanvasStatusSymbol,
  visualStateClassName,
  visualStateLabel
} from './GlobalCanvasStatusSymbol'
import type { CanvasQuickPeekState, CanvasSessionCardModel } from './global-canvas-ui-types'

export type GlobalCanvasQuickPeekDrawerProps = {
  quickPeek: CanvasQuickPeekState | null
  card: CanvasSessionCardModel | null
  now: number
  hasTray: boolean
  onClose: () => void
  onSettle: (rowKey: string) => void
  onOpenFullConversation: (rowKey: string) => void
}

export const GlobalCanvasQuickPeekDrawer = React.memo(function GlobalCanvasQuickPeekDrawer({
  quickPeek,
  card,
  now,
  hasTray,
  onClose,
  onSettle,
  onOpenFullConversation
}: GlobalCanvasQuickPeekDrawerProps): React.JSX.Element | null {
  const snapshot = useMemo(() => (quickPeek ? { quickPeek, card } : null), [quickPeek, card])
  const presence = useCanvasPresence(snapshot)
  if (!presence.value) {
    return null
  }
  return (
    <QuickPeekContent
      quickPeek={presence.value.quickPeek}
      card={presence.value.card}
      now={now}
      hasTray={hasTray}
      onClose={onClose}
      onSettle={onSettle}
      onOpenFullConversation={onOpenFullConversation}
      presence={presence}
    />
  )
})

function QuickPeekContent({
  quickPeek,
  card,
  now,
  hasTray,
  onClose,
  onSettle,
  onOpenFullConversation,
  presence
}: Omit<GlobalCanvasQuickPeekDrawerProps, 'quickPeek'> & {
  quickPeek: CanvasQuickPeekState
  presence: ReturnType<
    typeof useCanvasPresence<{
      quickPeek: CanvasQuickPeekState
      card: CanvasSessionCardModel | null
    }>
  >
}) {
  const t = useTranslate()
  const visualState = card?.visualState ?? 'idle'
  const stateClass = visualStateClassName(visualState)
  const stateText = visualStateLabel(visualState, t)
  const rawContextPercent = quickPeek.contextUsagePercent ?? card?.contextUsagePercent
  const highContextPercent = shouldShowContextBadge(rawContextPercent)
    ? Math.round(rawContextPercent)
    : null
  const canSettle = Boolean(card?.canSettle && visualState !== 'settled')
  const recentMessages = quickPeek.messages.slice(-3)

  return (
    <aside
      className={cn('orca-gc-peek', hasTray && 'is-raised')}
      data-fm-state={presence.state}
      inert={presence.state === 'exiting'}
      aria-hidden={presence.state === 'exiting'}
      onAnimationEnd={presence.onAnimationEnd}
      role="complementary"
      aria-label={t('globalCanvas.quickPeekDrawerAria', 'Quick Peek')}
      data-quick-peek-drawer={presence.state !== 'exiting' ? quickPeek.rowKey : undefined}
    >
      <div className="orca-gc-peek-hdr">
        <div className="min-w-0 flex-1">
          <div className="orca-gc-peek-title">
            {card?.title ?? t('globalCanvas.untitledSession', 'Session')}
          </div>
          <div className="orca-gc-peek-meta">
            <span className={cn('orca-gc-state-pill', stateClass)}>
              <GlobalCanvasStatusSymbol state={visualState} />
              <span>{stateText}</span>
            </span>
            {card?.hostLabel ? <span className="orca-gc-host-chip">{card.hostLabel}</span> : null}
            {card?.groupLabel ? <span className="min-w-0 truncate">{card.groupLabel}</span> : null}
            {highContextPercent !== null ? (
              <span className="orca-gc-ctx-badge" data-peek-ctx-badge="">
                {t('globalCanvas.contextUsage', 'Ctx {{percent}}%', {
                  percent: highContextPercent
                })}
              </span>
            ) : null}
          </div>
        </div>
        <button
          type="button"
          className="orca-gc-icon-btn"
          aria-label={t('globalCanvas.closeQuickPeek', 'Close Quick Peek')}
          onClick={onClose}
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      </div>

      <div className="orca-gc-peek-body scrollbar-sleek">
        {quickPeek.sessionBrief?.text ? (
          <div className="orca-gc-peek-brief" data-peek-session-brief="">
            <div className="orca-gc-peek-brief-lbl">
              {t('globalCanvas.sessionBriefReadOnly', 'Session brief (read-only)')}
            </div>
            <div>{quickPeek.sessionBrief.text}</div>
          </div>
        ) : null}

        {quickPeek.loading ? (
          <div className="flex flex-col gap-2" data-peek-loading="">
            <div className="orca-gc-peek-skeleton" />
            <div className="orca-gc-peek-skeleton" />
          </div>
        ) : quickPeek.error ? (
          <div className="flex flex-col gap-2" data-peek-error="">
            <div className="orca-gc-hub-notice">{quickPeek.error}</div>
            {quickPeek.fallbackSummary ? (
              <div className="orca-gc-peek-msg">{quickPeek.fallbackSummary}</div>
            ) : null}
          </div>
        ) : recentMessages.length > 0 ? (
          recentMessages.map((message) => {
            const timeLabel = formatCompactCardTime(message.timestamp, now)
            return (
              <div key={message.id} className="orca-gc-peek-msg" data-peek-message={message.role}>
                <div className="orca-gc-peek-msg-meta">
                  <span>
                    {message.role === 'user'
                      ? t('globalCanvas.messageRoleUser', 'You')
                      : t('globalCanvas.messageRoleAssistant', 'Assistant')}
                  </span>
                  {timeLabel ? <span>{timeLabel}</span> : null}
                </div>
                <div>{message.text}</div>
              </div>
            )
          })
        ) : quickPeek.fallbackSummary ? (
          <div className="orca-gc-peek-msg" data-peek-fallback="">
            {quickPeek.fallbackSummary}
          </div>
        ) : (
          <div className="orca-gc-hub-notice" data-peek-empty="">
            {t('globalCanvas.quickPeekEmpty', 'No recent messages to preview.')}
          </div>
        )}
      </div>

      <div className="orca-gc-peek-foot" data-peek-footer="">
        <button
          type="button"
          className="orca-gc-btn"
          data-peek-settle-btn=""
          disabled={!canSettle}
          onClick={() => onSettle(quickPeek.rowKey)}
        >
          <Check className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{t('globalCanvas.markAsSettled', 'Mark as settled')}</span>
        </button>
        <button
          type="button"
          className="orca-gc-btn is-primary flex-1 justify-center"
          data-peek-open-chat-btn=""
          onClick={() => onOpenFullConversation(quickPeek.rowKey)}
        >
          <span>{t('globalCanvas.openFullConversation', 'Open full conversation')}</span>
          <ArrowUpRight className="size-3.5 shrink-0" aria-hidden="true" />
        </button>
      </div>
    </aside>
  )
}
