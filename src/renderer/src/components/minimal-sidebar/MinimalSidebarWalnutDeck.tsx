import React, {
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties
} from 'react'
import { woodWalnut3x } from '@/components/fork-motion'
import {
  readPrefersReducedMotion,
  usePrefersReducedMotion
} from '@/hooks/theme/usePrefersReducedMotion'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { MinimalSidebarView, MinimalUrgentTone } from './minimal-sidebar-types'
import {
  VIEW_SLOT_ORDER,
  WALNUT_DURATION_MS,
  WALNUT_REVERSE_CUTOFF_MS,
  createWalnutArbiter,
  deriveWalnutPhase,
  directoryTabAriaLabel,
  formatTabBadgeCount,
  getElementWalnutAnimations,
  getWalnutAnimations,
  isAnimationReversingOrPreCutoff,
  readAnimationElapsedMs,
  readThemeTransitionDisabled,
  resolveTileExpose,
  resolveTileLabelAnim,
  resolveWalnutState,
  resolveWalnutTabKeySlot,
  resumeWalnutForwardAnimations,
  slotClassName,
  startWalnutDrainAnimations,
  subscribeThemeTransitionDisabled,
  urgentToneClass,
  workingStatusTone,
  type SlotIndex,
  type WalnutArbiter,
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
  const themeTransitionDisabled = useSyncExternalStore(
    subscribeThemeTransitionDisabled,
    readThemeTransitionDisabled,
    () => false
  )
  const reduced = prefersReduced || readPrefersReducedMotion() || themeTransitionDisabled
  const deckRef = useRef<HTMLDivElement | null>(null)
  const arbiterRef = useRef<WalnutArbiter>(createWalnutArbiter())
  const tabRefs = useRef<
    readonly [HTMLButtonElement | null, HTMLButtonElement | null, HTMLButtonElement | null]
  >([null, null, null])

  const [phase, setPhase] = useState<WalnutPhase>(() => ({
    kind: 'steady',
    active: view,
    previous: null,
    epoch: 0
  }))

  const derivedPhase = deriveWalnutPhase(phase, view, reduced)
  if (derivedPhase !== null) {
    setPhase(derivedPhase)
  }

  useLayoutEffect(() => {
    const arbiter = arbiterRef.current
    if (reduced) {
      arbiter.epoch = phase.epoch
      arbiter.settledEpoch = Math.max(arbiter.settledEpoch, phase.epoch)
      arbiter.draining = 'none'
      arbiter.startedAt = 0
      return
    }
    if (phase.kind === 'cooldown') {
      const frame = window.requestAnimationFrame(() => {
        setPhase((current) => {
          if (current.kind !== 'cooldown' || current.epoch !== phase.epoch) {
            return current
          }
          if (current.active === view || readThemeTransitionDisabled()) {
            return {
              kind: 'steady',
              active: view,
              previous: current.active === view ? current.previous : current.active,
              epoch: current.epoch
            }
          }
          return {
            kind: 'animating',
            from: current.active,
            to: view,
            priorPrevious: current.previous,
            epoch: current.epoch + 1
          }
        })
      })
      return () => window.cancelAnimationFrame(frame)
    }
    if (phase.kind !== 'animating') {
      arbiter.draining = 'none'
      arbiter.startedAt = 0
      return
    }

    const animations = getWalnutAnimations(deckRef.current)
    const now = performance.now()
    if (arbiter.epoch !== phase.epoch) {
      arbiter.epoch = phase.epoch
      arbiter.draining = 'none'
      arbiter.startedAt = now
    } else if (arbiter.startedAt === 0) {
      arbiter.startedAt = now
    }
    let cancelled = false
    const currentEpoch = phase.epoch

    const settleEpoch = (nextPhase: WalnutPhase): void => {
      if (cancelled || arbiter.settledEpoch >= currentEpoch) {
        return
      }
      cancelled = true
      arbiter.settledEpoch = currentEpoch
      arbiter.startedAt = 0
      setPhase((current) =>
        current.kind === 'animating' && current.epoch === currentEpoch ? nextPhase : current
      )
    }

    // Normal completion or resumed target: keep playback forward at 1x.
    if (phase.to === view) {
      arbiter.draining = 'none'
      resumeWalnutForwardAnimations(animations)
      const elapsed = readAnimationElapsedMs(animations, now - arbiter.startedAt)
      const remaining = Math.max(0, WALNUT_DURATION_MS - elapsed)
      const timer = window.setTimeout(() => {
        settleEpoch({
          kind: 'steady',
          active: phase.to,
          previous: phase.from,
          epoch: currentEpoch
        })
      }, remaining + 120)
      return () => {
        cancelled = true
        window.clearTimeout(timer)
      }
    }

    // Interrupted mid-flight: reverse smoothly before z-flip or accelerate forward after z-flip.
    const elapsed = readAnimationElapsedMs(animations, now - arbiter.startedAt)
    const shouldReverse = elapsed < WALNUT_REVERSE_CUTOFF_MS
    arbiter.draining = shouldReverse ? 'reverse' : 'forward'
    const settledPhase: WalnutPhase = shouldReverse
      ? { kind: 'cooldown', active: phase.from, previous: phase.priorPrevious, epoch: currentEpoch }
      : { kind: 'cooldown', active: phase.to, previous: phase.from, epoch: currentEpoch }

    const finishDrain = (): void => {
      settleEpoch(settledPhase)
    }

    if (shouldReverse && elapsed <= 1) {
      finishDrain()
      return () => {
        cancelled = true
      }
    }

    const fallbackMs = startWalnutDrainAnimations(animations, elapsed, shouldReverse, finishDrain)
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
    const targetSlot = resolveWalnutTabKeySlot(event.key, slot)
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
    if (tabId !== phase.to || !event.animationName.startsWith('orca-ms-walnut-draw-')) {
      return
    }
    const arbiter = arbiterRef.current
    // Single arbiter: ignore any animationend while draining, for settled/mismatched epochs, or reversed WAAPI runs.
    if (
      phase.to !== view ||
      arbiter.draining !== 'none' ||
      arbiter.epoch !== phase.epoch ||
      arbiter.settledEpoch >= phase.epoch
    ) {
      return
    }
    if (
      isAnimationReversingOrPreCutoff(
        getElementWalnutAnimations(event.currentTarget, event.animationName)
      )
    ) {
      return
    }
    const commitEpoch = phase.epoch
    arbiter.settledEpoch = commitEpoch
    arbiter.startedAt = 0
    setPhase((current) =>
      current.kind === 'animating' && current.epoch === commitEpoch
        ? { kind: 'steady', active: current.to, previous: current.from, epoch: commitEpoch }
        : current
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
        const lblAnim = resolveTileLabelAnim(phase, deckState, tab.slot, reduced)
        const drawFront =
          lblAnim === 'full-to-active' ||
          (tab.slot === 1 && (lblAnim === 'right-to-active' || lblAnim === 'left-to-active'))
        return (
          <div
            key={tab.id}
            aria-hidden="true"
            data-walnut-slot={tab.slot}
            data-walnut-expose={resolveTileExpose(deckState, tab.slot)}
            data-walnut-lbl-anim={lblAnim}
            data-walnut-draw-front={drawFront ? '1' : undefined}
            className={cn(
              'orca-ms-walnut-tile',
              slotClassName(tab.slot),
              visualActive === tab.id && 'is-active'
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
