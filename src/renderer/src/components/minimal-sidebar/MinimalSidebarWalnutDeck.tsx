import React, { useRef, useState, type CSSProperties } from 'react'
import { woodWalnut3x } from '@/components/fork-motion'
import {
  readPrefersReducedMotion,
  usePrefersReducedMotion
} from '@/hooks/theme/usePrefersReducedMotion'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { MinimalSidebarView, MinimalUrgentTone } from './minimal-sidebar-types'
import type { MinimalSidebarWorkingStatus } from './minimal-sidebar-working-view'
import './minimal-sidebar-walnut.css'

const VIEW_SLOT_ORDER: readonly MinimalSidebarView[] = ['status', 'bots', 'working']
const NEXT_SLOT: readonly [0 | 1 | 2, 0 | 1 | 2, 0 | 1 | 2] = [1, 2, 0]
const PREV_SLOT: readonly [0 | 1 | 2, 0 | 1 | 2, 0 | 1 | 2] = [2, 0, 1]

function viewSlotIndex(view: MinimalSidebarView): 0 | 1 | 2 {
  return view === 'status' ? 0 : view === 'bots' ? 1 : 2
}

function slotClassName(slot: 0 | 1 | 2): string {
  return slot === 0 ? 'is-slot-0' : slot === 1 ? 'is-slot-1' : 'is-slot-2'
}

function urgentToneClass(tone: MinimalUrgentTone | null): string {
  return tone ? `is-${tone}` : ''
}

function workingStatusTone(status: MinimalSidebarWorkingStatus | null): MinimalUrgentTone | null {
  return status === 'needs_you'
    ? 'yellow'
    : status === 'failed'
      ? 'red'
      : status === 'working'
        ? 'blue'
        : null
}

function formatTabBadgeCount(count: number, cap: 9 | 99): string {
  return count > cap ? `${cap}+` : String(count)
}

function directoryTabAriaLabel(
  label: string,
  doneUnreadCount: number,
  urgentCount: number,
  workingCount: number,
  t: Translate
): string {
  if (doneUnreadCount > 0) {
    return t('minimalSidebar.viewTabUnreadAria', '{{label}}, {{count}} unread', {
      label,
      count: doneUnreadCount
    })
  }
  if (urgentCount > 0) {
    return t('minimalSidebar.viewTabNeedsAttentionAria', '{{label}}, {{count}} needing attention', {
      label,
      count: urgentCount
    })
  }
  if (workingCount > 0) {
    return t('minimalSidebar.viewTabWorkingAria', '{{label}}, {{count}} working', {
      label,
      count: workingCount
    })
  }
  return t('minimalSidebar.viewTabIdleAria', '{{label}}, 0 active', { label })
}

type DeckHistory = {
  readonly current: MinimalSidebarView
  readonly previous: MinimalSidebarView | null
}

function resolveWalnutState(
  current: MinimalSidebarView,
  previous: MinimalSidebarView | null,
  reduced: boolean
): string {
  const to = viewSlotIndex(current)
  if (previous === null || previous === current) {
    return `init-${to}`
  }
  const from = viewSlotIndex(previous)
  return reduced ? `steady-${from}${to}` : `${from}${to}`
}

export type MinimalSidebarWalnutDeckProps = {
  view: MinimalSidebarView
  sessionDoneUnreadCount: number
  sessionUrgentCount: number
  sessionWorkingCount?: number
  botDoneUnreadCount: number
  botUrgentCount: number
  botWorkingCount?: number
  workingCount?: number
  workingBadgeStatus?: MinimalSidebarWorkingStatus | null
  isUltraNarrow?: boolean
  onSelectView: (view: MinimalSidebarView) => void
}

const DECK_GRAIN_STYLE: CSSProperties & { '--ms-walnut-grain': string } = {
  '--ms-walnut-grain': `url("${woodWalnut3x}")`
}

export const MinimalSidebarWalnutDeck = React.memo(function MinimalSidebarWalnutDeck({
  view,
  sessionDoneUnreadCount,
  sessionUrgentCount,
  sessionWorkingCount = 0,
  botDoneUnreadCount,
  botUrgentCount,
  botWorkingCount = 0,
  workingCount = 0,
  workingBadgeStatus = null,
  isUltraNarrow = false,
  onSelectView
}: MinimalSidebarWalnutDeckProps): React.JSX.Element {
  const t = useTranslate()
  const prefersReduced = usePrefersReducedMotion()
  const reduced = prefersReduced || readPrefersReducedMotion()
  const tabRefs = useRef<
    readonly [HTMLButtonElement | null, HTMLButtonElement | null, HTMLButtonElement | null]
  >([null, null, null])
  const [history, setHistory] = useState<DeckHistory>(() => ({
    current: view,
    previous: null
  }))
  if (history.current !== view) {
    setHistory({
      current: view,
      previous: history.current
    })
  }

  const workingBadgeTone = workingCount > 0 ? workingStatusTone(workingBadgeStatus) : null
  const sessionsLabel = t('minimalSidebar.viewTodos', 'Sessions')
  const botsLabel = t('minimalSidebar.viewBots', 'Bots')
  const workingLabel = t('minimalSidebar.viewWorking', 'Working')

  const tabs: readonly {
    readonly id: MinimalSidebarView
    readonly slot: 0 | 1 | 2
    readonly label: string
    readonly ariaLabel: string
    readonly count: number | null
    readonly tone: MinimalUrgentTone | null
    readonly badgeCap: 9 | 99
  }[] = [
    {
      id: 'status',
      slot: 0,
      label: sessionsLabel,
      ariaLabel: directoryTabAriaLabel(
        sessionsLabel,
        sessionDoneUnreadCount,
        sessionUrgentCount,
        sessionWorkingCount,
        t
      ),
      count: sessionDoneUnreadCount > 0 ? sessionDoneUnreadCount : null,
      tone: sessionDoneUnreadCount > 0 ? 'green' : null,
      badgeCap: 99
    },
    {
      id: 'bots',
      slot: 1,
      label: botsLabel,
      ariaLabel: directoryTabAriaLabel(
        botsLabel,
        botDoneUnreadCount,
        botUrgentCount,
        botWorkingCount,
        t
      ),
      count: botDoneUnreadCount > 0 ? botDoneUnreadCount : null,
      tone: botDoneUnreadCount > 0 ? 'green' : null,
      badgeCap: 99
    },
    {
      id: 'working',
      slot: 2,
      label: workingLabel,
      ariaLabel: t(
        'minimalSidebar.viewTabWorkingFollowUpAria',
        '{{label}}, {{count}} active to follow up',
        { label: workingLabel, count: workingCount }
      ),
      count: workingCount,
      tone: workingBadgeTone,
      badgeCap: isUltraNarrow ? 9 : 99
    }
  ]

  const deckState = resolveWalnutState(history.current, history.previous, reduced)
  const setTabRef = (slot: 0 | 1 | 2, node: HTMLButtonElement | null): void => {
    const next: [HTMLButtonElement | null, HTMLButtonElement | null, HTMLButtonElement | null] = [
      tabRefs.current[0],
      tabRefs.current[1],
      tabRefs.current[2]
    ]
    next[slot] = node
    tabRefs.current = next
  }

  const handleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    slot: 0 | 1 | 2
  ): void => {
    let targetSlot: 0 | 1 | 2 | null = null
    if (event.key === 'ArrowRight') {
      targetSlot = NEXT_SLOT[slot]
    } else if (event.key === 'ArrowLeft') {
      targetSlot = PREV_SLOT[slot]
    } else if (event.key === 'Home') {
      targetSlot = 0
    } else if (event.key === 'End') {
      targetSlot = 2
    }
    if (targetSlot === null) {
      return
    }
    event.preventDefault()
    tabRefs.current[targetSlot]?.focus()
    onSelectView(VIEW_SLOT_ORDER[targetSlot]!)
  }

  return (
    <div
      className="orca-ms-walnut-deck"
      role="tablist"
      aria-label={t('minimalSidebar.viewsLabel', 'Sidebar views')}
      data-walnut-state={deckState}
      data-walnut-active={history.current}
      data-walnut-prev={history.previous ?? ''}
      data-walnut-motion={reduced ? 'reduced' : 'full'}
      style={DECK_GRAIN_STYLE}
    >
      <div className="orca-ms-walnut-well" aria-hidden="true" />
      {tabs.map((tab) => {
        const isActive = view === tab.id
        return (
          <button
            key={tab.id}
            ref={(node) => setTabRef(tab.slot, node)}
            type="button"
            role="tab"
            tabIndex={isActive ? 0 : -1}
            aria-selected={isActive}
            aria-label={tab.ariaLabel}
            data-walnut-slot={tab.slot}
            className={cn('orca-ms-walnut-tile', slotClassName(tab.slot), isActive && 'is-active')}
            onClick={() => onSelectView(tab.id)}
            onKeyDown={(event) => handleTabKeyDown(event, tab.slot)}
          >
            <span className="orca-ms-walnut-air-shadow" aria-hidden="true" />
            <span className="orca-ms-walnut-face">
              <span className="orca-ms-walnut-grain" aria-hidden="true" />
              <span className="orca-ms-walnut-dim" aria-hidden="true" />
              <span className="orca-ms-walnut-sheen" aria-hidden="true" />
              <span className="orca-ms-walnut-lbl">
                <span className="orca-ms-view-label">{tab.label}</span>
                {tab.count !== null ? (
                  <span
                    aria-hidden="true"
                    className={cn(
                      'orca-ms-view-cnt orca-ms-walnut-cnt',
                      urgentToneClass(tab.tone),
                      tab.count === 0 && 'is-zero'
                    )}
                  >
                    {formatTabBadgeCount(tab.count, tab.badgeCap)}
                  </span>
                ) : null}
              </span>
            </span>
          </button>
        )
      })}
      <div className="orca-ms-walnut-lip" aria-hidden="true" />
    </div>
  )
})
