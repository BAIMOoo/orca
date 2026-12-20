import {
  WALNUT_DURATION_MS,
  WALNUT_INTERRUPT_RATE,
  WALNUT_REVERSE_CUTOFF_MS,
  WALNUT_Z_DRAW_SWAP_MS,
  WALNUT_Z_SINK_SWAP_MS,
  type WalnutZStage
} from './minimal-sidebar-walnut-deck'

// Clear-air stationary plateaus from CSS keyframes (1020ms): 22.5%..23.5% sink, 49.7%..51% draw.
const WALNUT_Z_SINK_PLATEAU_START_MS = 229.5
const WALNUT_Z_SINK_PLATEAU_END_MS = 239.7
const WALNUT_Z_DRAW_PLATEAU_START_MS = 506.94
const WALNUT_Z_DRAW_PLATEAU_END_MS = 520.2
const WALNUT_MAX_FRAME_STEP_MS = 20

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

function pickPrimaryWalnutAnimation(animations: readonly Animation[]): Animation | null {
  for (const anim of animations) {
    const name = 'animationName' in anim ? String(anim.animationName) : ''
    if (name.startsWith('orca-ms-walnut-draw-') || name.startsWith('orca-ms-walnut-sink-')) {
      return anim
    }
  }
  return animations[0] ?? null
}

function readAnimationPlaybackRate(animations: readonly Animation[], fallbackRate: number): number {
  const primary = pickPrimaryWalnutAnimation(animations)
  if (
    primary &&
    typeof primary.playbackRate === 'number' &&
    Number.isFinite(primary.playbackRate) &&
    primary.playbackRate !== 0
  ) {
    return primary.playbackRate
  }
  return fallbackRate
}

export function resolveWalnutZStage(
  elapsedMs: number,
  playbackRate = 1,
  frameStepMs = 0
): WalnutZStage {
  const step = Math.max(frameStepMs, 0)
  if (playbackRate < 0) {
    if (
      elapsedMs > WALNUT_Z_DRAW_SWAP_MS &&
      !(
        step > 0 &&
        elapsedMs <= WALNUT_Z_DRAW_PLATEAU_END_MS &&
        elapsedMs - step < WALNUT_Z_DRAW_PLATEAU_START_MS
      )
    ) {
      return 'post'
    }
    return elapsedMs > WALNUT_Z_SINK_SWAP_MS &&
      !(
        step > 0 &&
        elapsedMs <= WALNUT_Z_SINK_PLATEAU_END_MS &&
        elapsedMs - step < WALNUT_Z_SINK_PLATEAU_START_MS
      )
      ? 'mid'
      : 'pre'
  }
  if (
    elapsedMs >= WALNUT_Z_DRAW_SWAP_MS ||
    (step > 0 &&
      elapsedMs >= WALNUT_Z_DRAW_PLATEAU_START_MS &&
      elapsedMs + step > WALNUT_Z_DRAW_PLATEAU_END_MS)
  ) {
    return 'post'
  }
  return elapsedMs >= WALNUT_Z_SINK_SWAP_MS ||
    (step > 0 &&
      elapsedMs >= WALNUT_Z_SINK_PLATEAU_START_MS &&
      elapsedMs + step > WALNUT_Z_SINK_PLATEAU_END_MS)
    ? 'mid'
    : 'pre'
}

export function syncZStageFromAnimations(
  deckEl: HTMLDivElement | null,
  animations: readonly Animation[],
  fallbackElapsedMs: number,
  fallbackRate: number,
  frameStepMs = 0
): WalnutZStage | null {
  if (!deckEl) {
    return null
  }
  const elapsed = readAnimationElapsedMs(animations, fallbackElapsedMs)
  const rate = readAnimationPlaybackRate(animations, fallbackRate)
  const stage = resolveWalnutZStage(elapsed, rate, frameStepMs)
  if (deckEl.dataset.walnutZStage !== stage) {
    deckEl.dataset.walnutZStage = stage
  }
  return stage
}

export type WalnutZStageController = {
  sync: (
    deckEl: HTMLDivElement | null,
    animations: readonly Animation[],
    fallbackElapsed: () => number,
    playbackRate: number
  ) => void
  stop: () => void
}

export function createWalnutZStageSync(): WalnutZStageController {
  let activeDeck: HTMLDivElement | null = null
  let liveAnimations: readonly Animation[] = []
  let readFallback: () => number = () => 0
  let fallbackRate = 1
  let rafId: number | null = null
  let prevElapsed: number | null = null
  let lastBaseStepMs = 0

  const isTerminal = (stage: WalnutZStage | null, rate: number): boolean =>
    (rate > 0 && stage === 'post') || (rate < 0 && stage === 'pre')
  const cancelFrame = (): void => {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId)
      rafId = null
    }
  }

  const tick = (): void => {
    rafId = null
    if (!activeDeck) {
      return
    }
    if (liveAnimations.length === 0) {
      liveAnimations = getWalnutAnimations(activeDeck)
    }
    const elapsed = readAnimationElapsedMs(liveAnimations, readFallback())
    const rate = readAnimationPlaybackRate(liveAnimations, fallbackRate)
    let frameStepMs = 0
    if (liveAnimations.length > 0) {
      if (prevElapsed !== null) {
        const delta = rate < 0 ? prevElapsed - elapsed : elapsed - prevElapsed
        const absRate = Math.max(1, Math.abs(rate))
        if (delta > 0 && delta <= WALNUT_MAX_FRAME_STEP_MS * absRate) {
          frameStepMs = delta
          lastBaseStepMs = delta / absRate
        }
      }
      prevElapsed = elapsed
    }
    if (
      !isTerminal(
        syncZStageFromAnimations(activeDeck, liveAnimations, elapsed, rate, frameStepMs),
        rate
      )
    ) {
      rafId = window.requestAnimationFrame(tick)
    }
  }

  return {
    sync(deckEl, animations, fallbackElapsed, playbackRate) {
      activeDeck = deckEl
      liveAnimations = animations
      readFallback = fallbackElapsed
      fallbackRate = playbackRate
      if (!deckEl) {
        cancelFrame()
        prevElapsed = null
        lastBaseStepMs = 0
        return
      }
      const elapsed = readAnimationElapsedMs(liveAnimations, readFallback())
      const rate = readAnimationPlaybackRate(liveAnimations, fallbackRate)
      const step =
        liveAnimations.length > 0 && lastBaseStepMs > 0 ? lastBaseStepMs * Math.abs(rate) : 0
      prevElapsed = liveAnimations.length > 0 ? elapsed : null
      if (isTerminal(syncZStageFromAnimations(deckEl, liveAnimations, elapsed, rate, step), rate)) {
        cancelFrame()
        return
      }
      // Preserve an active rAF at the front of the queue across mid-flight rate changes.
      if (rafId === null) {
        rafId = window.requestAnimationFrame(tick)
      }
    },
    stop() {
      activeDeck = null
      liveAnimations = []
      prevElapsed = null
      lastBaseStepMs = 0
      cancelFrame()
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
  const primary = pickPrimaryWalnutAnimation(animations)
  if (primary && typeof primary.currentTime === 'number' && Number.isFinite(primary.currentTime)) {
    return Math.max(0, Math.min(WALNUT_DURATION_MS, primary.currentTime))
  }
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
