import type { Translate } from '@/i18n/use-translate'
import type { MinimalSidebarView, MinimalUrgentTone } from './minimal-sidebar-types'
import type { MinimalSidebarWorkingStatus } from './minimal-sidebar-working-view'

export const VIEW_SLOT_ORDER: readonly MinimalSidebarView[] = ['status', 'bots', 'working']
export const NEXT_SLOT: readonly [0 | 1 | 2, 0 | 1 | 2, 0 | 1 | 2] = [1, 2, 0]
export const PREV_SLOT: readonly [0 | 1 | 2, 0 | 1 | 2, 0 | 1 | 2] = [2, 0, 1]
export const WALNUT_DURATION_MS = 1020
export const WALNUT_REVERSE_CUTOFF_MS = 500
export const WALNUT_INTERRUPT_RATE = 3
// Midpoints of the stationary clear-air plateaus (22.5%..23.5% sink, 49.7%..51% draw).
export const WALNUT_Z_SINK_SWAP_MS = 235
export const WALNUT_Z_DRAW_SWAP_MS = 513

export type SlotIndex = 0 | 1 | 2
export type WalnutDrainDirection = 'none' | 'reverse' | 'forward'
export type WalnutZStage = 'pre' | 'mid' | 'post'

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

export type WalnutTabDescriptor = {
  readonly id: MinimalSidebarView
  readonly slot: SlotIndex
  readonly label: string
  readonly ariaLabel: string
  readonly count: number | null
  readonly tone: MinimalUrgentTone | null
  readonly badgeCap: 9 | 99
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

export function buildWalnutTabs(input: {
  readonly sessionDoneUnreadCount: number
  readonly sessionUrgentCount: number
  readonly sessionWorkingCount: number
  readonly botDoneUnreadCount: number
  readonly botUrgentCount: number
  readonly botWorkingCount: number
  readonly workingCount: number
  readonly workingBadgeStatus: MinimalSidebarWorkingStatus | null
  readonly isUltraNarrow: boolean
  readonly t: Translate
}): readonly WalnutTabDescriptor[] {
  const { t } = input
  const workingBadgeTone =
    input.workingCount > 0 ? workingStatusTone(input.workingBadgeStatus) : null
  const sessionsLabel = t('minimalSidebar.viewTodos', 'Sessions')
  const botsLabel = t('minimalSidebar.viewBots', 'Bots')
  const workingLabel = t('minimalSidebar.viewWorking', 'Working')
  return [
    {
      id: 'status',
      slot: 0,
      label: sessionsLabel,
      ariaLabel: directoryTabAriaLabel(
        sessionsLabel,
        input.sessionDoneUnreadCount,
        input.sessionUrgentCount,
        input.sessionWorkingCount,
        t
      ),
      count: input.sessionDoneUnreadCount > 0 ? input.sessionDoneUnreadCount : null,
      tone: input.sessionDoneUnreadCount > 0 ? 'green' : null,
      badgeCap: 99
    },
    {
      id: 'bots',
      slot: 1,
      label: botsLabel,
      ariaLabel: directoryTabAriaLabel(
        botsLabel,
        input.botDoneUnreadCount,
        input.botUrgentCount,
        input.botWorkingCount,
        t
      ),
      count: input.botDoneUnreadCount > 0 ? input.botDoneUnreadCount : null,
      tone: input.botDoneUnreadCount > 0 ? 'green' : null,
      badgeCap: 99
    },
    {
      id: 'working',
      slot: 2,
      label: workingLabel,
      ariaLabel: t(
        'minimalSidebar.viewTabWorkingFollowUpAria',
        '{{label}}, {{count}} active to follow up',
        { label: workingLabel, count: input.workingCount }
      ),
      count: input.workingCount,
      tone: workingBadgeTone,
      badgeCap: input.isUltraNarrow ? 9 : 99
    }
  ]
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

export function isWalnutDrawFront(phase: WalnutPhase, slot: SlotIndex, reduced: boolean): boolean {
  if (reduced || phase.kind !== 'animating') {
    return false
  }
  const from = viewSlotIndex(phase.from)
  const to = viewSlotIndex(phase.to)
  if (slot !== to || from === 1) {
    return false
  }
  const prevState = resolveWalnutState(
    { kind: 'steady', active: phase.from, previous: phase.priorPrevious, epoch: phase.epoch },
    false
  )
  return (
    (to === 1 &&
      (prevState === 'init-0' || prevState === 'steady-10' || prevState === 'steady-12')) ||
    (to === 2 && prevState === 'steady-20') ||
    (to === 0 && (prevState === 'init-2' || prevState === 'steady-02'))
  )
}

export function resolveWalnutZStage(elapsedMs: number): WalnutZStage {
  if (elapsedMs >= WALNUT_Z_DRAW_SWAP_MS) {
    return 'post'
  }
  if (elapsedMs >= WALNUT_Z_SINK_SWAP_MS) {
    return 'mid'
  }
  return 'pre'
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

export {
  getElementWalnutAnimations,
  getWalnutAnimations,
  isAnimationReversingOrPreCutoff,
  readAnimationElapsedMs,
  readThemeTransitionDisabled,
  resumeWalnutForwardAnimations,
  scheduleWalnutZStageSync,
  startWalnutDrainAnimations,
  subscribeThemeTransitionDisabled
} from './minimal-sidebar-walnut-waapi'
