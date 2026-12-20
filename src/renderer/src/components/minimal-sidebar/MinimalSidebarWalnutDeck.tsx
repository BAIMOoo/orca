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
import type { MinimalSidebarView } from './minimal-sidebar-types'
import {
  VIEW_SLOT_ORDER,
  WALNUT_DURATION_MS,
  WALNUT_INTERRUPT_RATE,
  WALNUT_REVERSE_CUTOFF_MS,
  buildWalnutTabs,
  createWalnutArbiter,
  createWalnutZStageSync,
  deriveWalnutPhase,
  formatTabBadgeCount,
  getElementWalnutAnimations,
  getWalnutAnimations,
  isAnimationReversingOrPreCutoff,
  isWalnutDrawFront,
  readAnimationElapsedMs,
  readThemeTransitionDisabled,
  resolveWalnutState,
  resolveWalnutTabKeySlot,
  resumeWalnutForwardAnimations,
  slotClassName,
  startWalnutDrainAnimations,
  subscribeThemeTransitionDisabled,
  urgentToneClass,
  type SlotIndex,
  type WalnutArbiter,
  type WalnutPhase,
  type WalnutZStageController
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
  const zSyncRef = useRef<WalnutZStageController | null>(null)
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

  useLayoutEffect(() => () => zSyncRef.current?.stop(), [])

  useLayoutEffect(() => {
    const arbiter = arbiterRef.current
    const deckEl = deckRef.current
    const zSync = zSyncRef.current ?? createWalnutZStageSync()
    zSyncRef.current = zSync
    const clearZStage = (): void => {
      zSync.stop()
      if (deckEl && 'walnutZStage' in deckEl.dataset) {
        delete deckEl.dataset.walnutZStage
      }
    }
    if (reduced) {
      clearZStage()
      arbiter.epoch = phase.epoch
      arbiter.settledEpoch = Math.max(arbiter.settledEpoch, phase.epoch)
      arbiter.draining = 'none'
      arbiter.startedAt = 0
      return
    }
    if (phase.kind === 'cooldown') {
      clearZStage()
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
      clearZStage()
      arbiter.draining = 'none'
      arbiter.startedAt = 0
      return
    }

    const animations = getWalnutAnimations(deckEl)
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

    if (phase.to === view) {
      arbiter.draining = 'none'
      resumeWalnutForwardAnimations(animations)
      const elapsed = readAnimationElapsedMs(animations, now - arbiter.startedAt)
      zSync.sync(deckEl, animations, () => elapsed + performance.now() - now, 1)
      const timer = window.setTimeout(
        () => {
          settleEpoch({
            kind: 'steady',
            active: phase.to,
            previous: phase.from,
            epoch: currentEpoch
          })
        },
        Math.max(0, WALNUT_DURATION_MS - elapsed) + 120
      )
      return () => {
        cancelled = true
        window.clearTimeout(timer)
      }
    }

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
      zSync.stop()
      finishDrain()
      return () => {
        cancelled = true
      }
    }

    const rate = shouldReverse ? -WALNUT_INTERRUPT_RATE : WALNUT_INTERRUPT_RATE
    const fallbackMs = startWalnutDrainAnimations(animations, elapsed, shouldReverse, finishDrain)
    zSync.sync(deckEl, animations, () => elapsed + (performance.now() - now) * rate, rate)
    const timer = window.setTimeout(finishDrain, fallbackMs)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [phase, reduced, view])

  const tabs = buildWalnutTabs({
    sessionDoneUnreadCount,
    sessionUrgentCount,
    sessionWorkingCount,
    botDoneUnreadCount,
    botUrgentCount,
    botWorkingCount,
    workingCount,
    workingBadgeStatus,
    isUltraNarrow,
    t
  })

  const deckState = resolveWalnutState(phase, reduced)
  const visualActive = phase.kind === 'animating' ? phase.to : phase.active
  const visualPrev = phase.kind === 'animating' ? phase.from : (phase.previous ?? '')

  const setTabRef = (slot: SlotIndex, node: HTMLButtonElement | null): void => {
    const next: [HTMLButtonElement | null, HTMLButtonElement | null, HTMLButtonElement | null] = [
      ...tabRefs.current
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
    const target = event.target
    const fromSlotOrBody =
      target === event.currentTarget ||
      (target instanceof HTMLElement && target.classList.contains('orca-ms-walnut-body'))
    if (!fromSlotOrBody || phase.kind !== 'animating') {
      return
    }
    if (tabId !== phase.to || !event.animationName.startsWith('orca-ms-walnut-draw-')) {
      return
    }
    const arbiter = arbiterRef.current
    if (
      phase.to !== view ||
      arbiter.draining !== 'none' ||
      arbiter.epoch !== phase.epoch ||
      arbiter.settledEpoch >= phase.epoch
    ) {
      return
    }
    const targetAnims =
      target instanceof HTMLElement ? getElementWalnutAnimations(target, event.animationName) : []
    const anims =
      targetAnims.length > 0
        ? targetAnims
        : getElementWalnutAnimations(event.currentTarget, event.animationName)
    if (isAnimationReversingOrPreCutoff(anims)) {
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
        const drawFront = isWalnutDrawFront(phase, tab.slot, reduced)
        return (
          <div
            key={tab.id}
            aria-hidden="true"
            data-walnut-slot={tab.slot}
            data-walnut-draw-front={drawFront ? '1' : undefined}
            className={cn(
              'orca-ms-walnut-slot',
              'orca-ms-walnut-tile',
              slotClassName(tab.slot),
              visualActive === tab.id && 'is-active'
            )}
            onAnimationEnd={(event) => handleTileAnimationEnd(event, tab.id)}
          >
            <div className="orca-ms-walnut-body">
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
