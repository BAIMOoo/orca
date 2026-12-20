import type { Translate } from '@/i18n/use-translate'
import type { MinimalSidebarView, MinimalUrgentTone } from './minimal-sidebar-types'
import type { MinimalSidebarWorkingStatus } from './minimal-sidebar-working-view'

export const VIEW_SLOT_ORDER: readonly MinimalSidebarView[] = ['status', 'bots', 'working']
export const NEXT_SLOT: readonly [0 | 1 | 2, 0 | 1 | 2, 0 | 1 | 2] = [1, 2, 0]
export const PREV_SLOT: readonly [0 | 1 | 2, 0 | 1 | 2, 0 | 1 | 2] = [2, 0, 1]
export const WALNUT_DURATION_MS = 1020
export const WALNUT_REVERSE_CUTOFF_MS = 500
export const WALNUT_INTERRUPT_RATE = 3

export type SlotIndex = 0 | 1 | 2
export type TileExposeMode = 'full' | 'left' | 'right' | 'mid'
export type WalnutDrainDirection = 'none' | 'reverse' | 'forward'

export type WalnutArbiter = {
  epoch: number
  draining: WalnutDrainDirection
  settledEpoch: number
  startedAt: number
}

export type WalnutPhase =
  | {
      readonly kind: 'steady' | 'cooldown'
      readonly active: MinimalSidebarView
      readonly previous: MinimalSidebarView | null
      readonly epoch: number
    }
  | {
      readonly kind: 'animating'
      readonly from: MinimalSidebarView
      readonly to: MinimalSidebarView
      readonly priorPrevious: MinimalSidebarView | null
      readonly epoch: number
    }

export function createWalnutArbiter(): WalnutArbiter {
  return { epoch: 0, draining: 'none', settledEpoch: -1, startedAt: 0 }
}

export function deriveWalnutPhase(
  phase: WalnutPhase,
  view: MinimalSidebarView,
  reduced: boolean
): WalnutPhase | null {
  if (reduced) {
    if (phase.kind === 'animating') {
      return {
        kind: 'steady',
        active: view,
        previous: phase.to === view ? phase.from : phase.to,
        epoch: phase.epoch + 1
      }
    }
    if (phase.kind === 'cooldown' || phase.active !== view) {
      return {
        kind: 'steady',
        active: view,
        previous: phase.active === view ? phase.previous : phase.active,
        epoch: phase.epoch + 1
      }
    }
    return null
  }
  if (phase.kind === 'steady' && phase.active !== view) {
    return {
      kind: 'animating',
      from: phase.active,
      to: view,
      priorPrevious: phase.previous,
      epoch: phase.epoch + 1
    }
  }
  return null
}

export function viewSlotIndex(view: MinimalSidebarView): SlotIndex {
  return view === 'status' ? 0 : view === 'bots' ? 1 : 2
}

export function slotClassName(slot: SlotIndex): string {
  return slot === 0 ? 'is-slot-0' : slot === 1 ? 'is-slot-1' : 'is-slot-2'
}

export function urgentToneClass(tone: MinimalUrgentTone | null): string {
  return tone ? `is-${tone}` : ''
}

export function workingStatusTone(
  status: MinimalSidebarWorkingStatus | null
): MinimalUrgentTone | null {
  return status === 'needs_you'
    ? 'yellow'
    : status === 'failed'
      ? 'red'
      : status === 'working'
        ? 'blue'
        : null
}

export function formatTabBadgeCount(count: number, cap: 9 | 99): string {
  return count > cap ? `${cap}+` : String(count)
}

export function directoryTabAriaLabel(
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

export function resolveWalnutState(phase: WalnutPhase, reduced: boolean): string {
  if (phase.kind === 'animating') {
    const from = viewSlotIndex(phase.from)
    const to = viewSlotIndex(phase.to)
    return reduced ? `steady-${from}${to}` : `${from}${to}`
  }
  const to = viewSlotIndex(phase.active)
  if (phase.previous === null || phase.previous === phase.active) {
    return `init-${to}`
  }
  const from = viewSlotIndex(phase.previous)
  return `steady-${from}${to}`
}

const CENTER_STATES = new Set(['init-1', '01', 'steady-01', '21', 'steady-21'])

export function resolveTileExpose(deckState: string, slot: SlotIndex): TileExposeMode {
  if (deckState === 'init-0' || deckState === '10' || deckState === 'steady-10') {
    return slot === 0 ? 'full' : 'right'
  }
  if (
    deckState === '20' ||
    deckState === 'steady-20' ||
    deckState === 'init-2' ||
    deckState === '02' ||
    deckState === 'steady-02'
  ) {
    return slot === 1 ? 'mid' : 'full'
  }
  if (CENTER_STATES.has(deckState)) {
    return slot === 0 ? 'left' : slot === 1 ? 'full' : 'right'
  }
  return slot === 2 ? 'full' : 'left'
}

export function resolveTileLabelAnim(
  phase: WalnutPhase,
  deckState: string,
  slot: SlotIndex,
  reduced: boolean
): string | undefined {
  if (reduced || phase.kind !== 'animating') {
    return undefined
  }
  const prevState = resolveWalnutState(
    { kind: 'steady', active: phase.from, previous: phase.priorPrevious, epoch: phase.epoch },
    false
  )
  const fromPose =
    slot === viewSlotIndex(phase.from) ? 'active' : resolveTileExpose(prevState, slot)
  const toPose = slot === viewSlotIndex(phase.to) ? 'active' : resolveTileExpose(deckState, slot)
  return fromPose === toPose ? undefined : `${fromPose}-to-${toPose}`
}

const themeTransitionListeners = new Set<() => void>()
let themeTransitionObserver: MutationObserver | null = null

export function readThemeTransitionDisabled(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.documentElement.classList.contains('theme-transition-disabled')
  )
}

export function subscribeThemeTransitionDisabled(listener: () => void): () => void {
  themeTransitionListeners.add(listener)
  if (
    !themeTransitionObserver &&
    typeof document !== 'undefined' &&
    typeof MutationObserver !== 'undefined'
  ) {
    themeTransitionObserver = new MutationObserver(() => {
      for (const callback of themeTransitionListeners) {
        callback()
      }
    })
    themeTransitionObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class']
    })
  }
  return () => {
    themeTransitionListeners.delete(listener)
    if (themeTransitionListeners.size === 0 && themeTransitionObserver) {
      themeTransitionObserver.disconnect()
      themeTransitionObserver = null
    }
  }
}

export function getWalnutAnimations(deck: HTMLDivElement | null): Animation[] {
  if (!deck || typeof deck.getAnimations !== 'function') {
    return []
  }
  return deck.getAnimations({ subtree: true }).filter((anim) => {
    const name = 'animationName' in anim ? String(anim.animationName) : ''
    return name.startsWith('orca-ms-walnut-')
  })
}

export function getElementWalnutAnimations(
  el: HTMLElement | null,
  animationName?: string
): Animation[] {
  if (!el || typeof el.getAnimations !== 'function') {
    return []
  }
  return el.getAnimations().filter((anim) => {
    const name = 'animationName' in anim ? String(anim.animationName) : ''
    return animationName ? name === animationName : name.startsWith('orca-ms-walnut-')
  })
}

export function isAnimationReversingOrPreCutoff(animations: readonly Animation[]): boolean {
  return animations.some(
    (anim) =>
      anim.playbackRate < 0 ||
      (typeof anim.currentTime === 'number' &&
        Number.isFinite(anim.currentTime) &&
        anim.currentTime < WALNUT_REVERSE_CUTOFF_MS)
  )
}

export function readAnimationElapsedMs(
  animations: readonly Animation[],
  fallbackMs: number
): number {
  for (const anim of animations) {
    const current = anim.currentTime
    if (typeof current === 'number' && Number.isFinite(current)) {
      return Math.max(0, Math.min(WALNUT_DURATION_MS, current))
    }
  }
  return Math.max(0, Math.min(WALNUT_DURATION_MS, fallbackMs))
}

export function resumeWalnutForwardAnimations(animations: readonly Animation[]): void {
  for (const anim of animations) {
    if (anim.playbackRate !== 1) {
      anim.playbackRate = 1
    }
    if (
      anim.playState === 'finished' &&
      typeof anim.currentTime === 'number' &&
      anim.currentTime < WALNUT_DURATION_MS
    ) {
      anim.play()
    }
  }
}

export function startWalnutDrainAnimations(
  animations: readonly Animation[],
  elapsed: number,
  shouldReverse: boolean,
  onFinished: () => void
): number {
  if (animations.length > 0) {
    const rate = shouldReverse ? -WALNUT_INTERRUPT_RATE : WALNUT_INTERRUPT_RATE
    for (const anim of animations) {
      if (anim.currentTime === null) {
        anim.currentTime = elapsed
      }
      anim.playbackRate = rate
    }
    void Promise.allSettled(animations.map((anim) => anim.finished)).then(onFinished)
  }
  const travelMs = shouldReverse ? elapsed : WALNUT_DURATION_MS - elapsed
  return animations.length > 0
    ? Math.ceil(travelMs / WALNUT_INTERRUPT_RATE) + 80
    : Math.max(24, Math.ceil(travelMs / WALNUT_INTERRUPT_RATE))
}

export function resolveWalnutTabKeySlot(key: string, slot: SlotIndex): SlotIndex | null {
  return key === 'ArrowRight'
    ? NEXT_SLOT[slot]
    : key === 'ArrowLeft'
      ? PREV_SLOT[slot]
      : key === 'Home'
        ? 0
        : key === 'End'
          ? 2
          : null
}
