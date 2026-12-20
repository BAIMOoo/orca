import {
  WALNUT_DURATION_MS,
  WALNUT_INTERRUPT_RATE,
  WALNUT_REVERSE_CUTOFF_MS,
  WALNUT_Z_DRAW_SWAP_MS,
  WALNUT_Z_SINK_SWAP_MS,
  resolveWalnutZStage,
  type WalnutZStage
} from './minimal-sidebar-walnut-deck'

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

export function scheduleWalnutZStageSync(
  deckEl: HTMLDivElement | null,
  elapsedMs: number,
  playbackRate: number
): () => void {
  if (!deckEl) {
    return () => {}
  }
  const applyStage = (stage: WalnutZStage): void => {
    if (deckEl.dataset.walnutZStage !== stage) {
      deckEl.dataset.walnutZStage = stage
    }
  }
  applyStage(resolveWalnutZStage(elapsedMs))

  const timers: number[] = []
  const absRate = Math.max(0.01, Math.abs(playbackRate))
  const addSwap = (targetMs: number, nextStage: WalnutZStage): void => {
    const distance = playbackRate > 0 ? targetMs - elapsedMs : elapsedMs - targetMs
    if (distance <= 0) {
      return
    }
    const delayMs = Math.max(0, Math.round(distance / absRate))
    timers.push(window.setTimeout(() => applyStage(nextStage), delayMs))
  }

  if (playbackRate > 0) {
    addSwap(WALNUT_Z_SINK_SWAP_MS, 'mid')
    addSwap(WALNUT_Z_DRAW_SWAP_MS, 'post')
  } else if (playbackRate < 0) {
    addSwap(WALNUT_Z_DRAW_SWAP_MS, 'mid')
    addSwap(WALNUT_Z_SINK_SWAP_MS, 'pre')
  }

  return () => {
    for (const id of timers) {
      window.clearTimeout(id)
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
