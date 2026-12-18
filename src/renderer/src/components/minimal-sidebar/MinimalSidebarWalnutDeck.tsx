import React, { useEffect, useRef, useState, type CSSProperties } from 'react'
import { woodWalnut3x } from '@/components/fork-motion'
import {
  readPrefersReducedMotion,
  usePrefersReducedMotion
} from '@/hooks/theme/usePrefersReducedMotion'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { MinimalSidebarView, MinimalUrgentTone } from './minimal-sidebar-types'
import {
  NEXT_SLOT,
  PREV_SLOT,
  VIEW_SLOT_ORDER,
  WALNUT_DURATION_MS,
  WALNUT_INTERRUPT_RATE,
  WALNUT_REVERSE_CUTOFF_MS,
  directoryTabAriaLabel,
  formatTabBadgeCount,
  getWalnutAnimations,
  readAnimationElapsedMs,
  resolveTileExpose,
  resolveWalnutState,
  slotClassName,
  urgentToneClass,
  workingStatusTone,
  type SlotIndex,
  type WalnutPhase
} from './minimal-sidebar-walnut-deck'
import type { MinimalSidebarWorkingStatus } from './minimal-sidebar-working-view'
import './minimal-sidebar-walnut.css'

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
  const deckRef = useRef<HTMLDivElement | null>(null)
  const animStartedAtRef = useRef(0)
  const isReversingRef = useRef(false)
  const tabRefs = useRef<
    readonly [HTMLButtonElement | null, HTMLButtonElement | null, HTMLButtonElement | null]
  >([null, null, null])

  const [phase, setPhase] = useState<WalnutPhase>(() => ({
    kind: 'steady',
    active: view,
    previous: null
  }))

  if (reduced) {
    if (phase.kind === 'animating') {
      setPhase({
        kind: 'steady',
        active: view,
        previous: phase.to === view ? phase.from : phase.to
      })
    } else if (phase.kind === 'cooldown' || phase.active !== view) {
      setPhase({
        kind: 'steady',
        active: view,
        previous: phase.active === view ? phase.previous : phase.active
      })
    }
  } else if (phase.kind === 'steady' && phase.active !== view) {
    setPhase({
      kind: 'animating',
      from: phase.active,
      to: view,
      priorPrevious: phase.previous
    })
  }

  useEffect(() => {
    if (reduced) {
      isReversingRef.current = false
      return
    }
    if (phase.kind === 'cooldown') {
      isReversingRef.current = false
      const frame = window.requestAnimationFrame(() => {
        setPhase((current) => {
          if (current.kind !== 'cooldown') {
            return current
          }
          if (current.active === view) {
            return { kind: 'steady', active: current.active, previous: current.previous }
          }
          return {
            kind: 'animating',
            from: current.active,
            to: view,
            priorPrevious: current.previous
          }
        })
      })
      return () => window.cancelAnimationFrame(frame)
    }
    if (phase.kind !== 'animating') {
      isReversingRef.current = false
      return
    }

    const animations = getWalnutAnimations(deckRef.current)
    const now = performance.now()
    if (animStartedAtRef.current === 0) {
      animStartedAtRef.current = now
    }
    let cancelled = false

    // Normal completion or resumed target: keep playback forward at 1x.
    if (phase.to === view) {
      isReversingRef.current = false
      for (const anim of animations) {
        if (anim.playbackRate !== 1) {
          anim.playbackRate = 1
        }
      }
      const elapsed = readAnimationElapsedMs(animations, now - animStartedAtRef.current)
      const remaining = Math.max(0, WALNUT_DURATION_MS - elapsed)
      const timer = window.setTimeout(() => {
        if (!cancelled) {
          animStartedAtRef.current = 0
          setPhase({ kind: 'steady', active: phase.to, previous: phase.from })
        }
      }, remaining + 120)
      return () => {
        cancelled = true
        window.clearTimeout(timer)
      }
    }

    // Interrupted mid-flight: reverse smoothly before z-flip or accelerate forward after z-flip.
    const elapsed = readAnimationElapsedMs(animations, now - animStartedAtRef.current)
    const shouldReverse = elapsed < WALNUT_REVERSE_CUTOFF_MS
    isReversingRef.current = shouldReverse
    const settledPhase: WalnutPhase = shouldReverse
      ? { kind: 'cooldown', active: phase.from, previous: phase.priorPrevious }
      : { kind: 'cooldown', active: phase.to, previous: phase.from }

    const finishDrain = (): void => {
      if (cancelled) {
        return
      }
      cancelled = true
      animStartedAtRef.current = 0
      isReversingRef.current = false
      setPhase(settledPhase)
    }

    if (shouldReverse && elapsed <= 1) {
      finishDrain()
      return () => {
        cancelled = true
      }
    }

    if (animations.length > 0) {
      const rate = shouldReverse ? -WALNUT_INTERRUPT_RATE : WALNUT_INTERRUPT_RATE
      for (const anim of animations) {
        if (anim.currentTime === null) {
          anim.currentTime = elapsed
        }
        anim.playbackRate = rate
      }
      void Promise.allSettled(animations.map((anim) => anim.finished)).then(finishDrain)
    }

    const travelMs = shouldReverse ? elapsed : WALNUT_DURATION_MS - elapsed
    const fallbackMs =
      animations.length > 0
        ? Math.ceil(travelMs / WALNUT_INTERRUPT_RATE) + 80
        : Math.max(24, Math.ceil(travelMs / WALNUT_INTERRUPT_RATE))
    const timer = window.setTimeout(finishDrain, fallbackMs)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [phase, reduced, view])

  const workingBadgeTone = workingCount > 0 ? workingStatusTone(workingBadgeStatus) : null
  const sessionsLabel = t('minimalSidebar.viewTodos', 'Sessions')
  const botsLabel = t('minimalSidebar.viewBots', 'Bots')
  const workingLabel = t('minimalSidebar.viewWorking', 'Working')

  const tabs: readonly {
    readonly id: MinimalSidebarView
    readonly slot: SlotIndex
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

  const deckState = resolveWalnutState(phase, reduced)
  const visualActive = phase.kind === 'animating' ? phase.to : phase.active
  const visualPrev = phase.kind === 'animating' ? phase.from : (phase.previous ?? '')

  const setTabRef = (slot: SlotIndex, node: HTMLButtonElement | null): void => {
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
    slot: SlotIndex
  ): void => {
    let targetSlot: SlotIndex | null = null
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

  const handleTileAnimationEnd = (
    event: React.AnimationEvent<HTMLDivElement>,
    tabId: MinimalSidebarView
  ): void => {
    if (event.target !== event.currentTarget || phase.kind !== 'animating') {
      return
    }
    if (isReversingRef.current || tabId !== phase.to) {
      return
    }
    if (!event.animationName.startsWith('orca-ms-walnut-draw-')) {
      return
    }
    animStartedAtRef.current = 0
    setPhase(
      phase.to === view
        ? { kind: 'steady', active: phase.to, previous: phase.from }
        : { kind: 'cooldown', active: phase.to, previous: phase.from }
    )
  }

  return (
    <div
      ref={deckRef}
      className="orca-ms-walnut-deck"
      role="tablist"
      aria-label={t('minimalSidebar.viewsLabel', 'Sidebar views')}
      data-walnut-state={deckState}
      data-walnut-phase={phase.kind}
      data-walnut-active={visualActive}
      data-walnut-prev={visualPrev}
      data-walnut-motion={reduced ? 'reduced' : 'full'}
      style={DECK_GRAIN_STYLE}
    >
      <div className="orca-ms-walnut-well" aria-hidden="true" />
      {tabs.map((tab) => {
        const isVisualActive = visualActive === tab.id
        const expose = resolveTileExpose(deckState, tab.slot)
        const badgeText = tab.count !== null ? formatTabBadgeCount(tab.count, tab.badgeCap) : null
        return (
          <div
            key={tab.id}
            aria-hidden="true"
            data-walnut-slot={tab.slot}
            data-walnut-expose={expose}
            data-walnut-has-count={badgeText !== null ? 'true' : undefined}
            className={cn(
              'orca-ms-walnut-tile',
              slotClassName(tab.slot),
              isVisualActive && 'is-active'
            )}
            onAnimationEnd={(event) => handleTileAnimationEnd(event, tab.id)}
          >
            <span className="orca-ms-walnut-air-shadow" />
            <span className="orca-ms-walnut-face">
              <span className="orca-ms-walnut-grain" />
              <span className="orca-ms-walnut-dim" />
              <span className="orca-ms-walnut-sheen" />
              <span className="orca-ms-walnut-lbl">
                <span className="orca-ms-view-label">{tab.label}</span>
                {badgeText !== null ? (
                  <span
                    className={cn(
                      'orca-ms-walnut-cnt',
                      urgentToneClass(tab.tone),
                      tab.count === 0 && 'is-zero'
                    )}
                  >
                    {badgeText}
                  </span>
                ) : null}
              </span>
            </span>
          </div>
        )
      })}
      <div className="orca-ms-walnut-lip" aria-hidden="true" />
      <div className="orca-ms-walnut-hits">
        {tabs.map((tab) => {
          const isActive = view === tab.id
          const badgeText = tab.count !== null ? formatTabBadgeCount(tab.count, tab.badgeCap) : null
          return (
            <button
              key={tab.id}
              ref={(node) => setTabRef(tab.slot, node)}
              type="button"
              role="tab"
              tabIndex={isActive ? 0 : -1}
              aria-selected={isActive}
              aria-label={tab.ariaLabel}
              title={tab.label}
              data-walnut-slot={tab.slot}
              className={cn('orca-ms-walnut-hit', slotClassName(tab.slot), isActive && 'is-active')}
              onClick={() => onSelectView(tab.id)}
              onKeyDown={(event) => handleTabKeyDown(event, tab.slot)}
            >
              {badgeText !== null ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    'orca-ms-view-cnt sr-only',
                    urgentToneClass(tab.tone),
                    tab.count === 0 && 'is-zero'
                  )}
                >
                  {badgeText}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>
    </div>
  )
})
