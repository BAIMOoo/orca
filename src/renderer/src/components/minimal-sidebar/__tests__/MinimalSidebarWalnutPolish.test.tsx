// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MinimalSidebarWalnutDeck } from '../MinimalSidebarWalnutDeck'
import type { MinimalSidebarView } from '../minimal-sidebar-types'
import { getWalnutAnimations, resolveTileLabelAnim } from '../minimal-sidebar-walnut-deck'

const walnutCss = readFileSync(resolve(__dirname, '../minimal-sidebar-walnut.css'), 'utf8')
const sidebarCss = readFileSync(resolve(__dirname, '../minimal-sidebar.css'), 'utf8')

function extractKeyframesBlocks(css: string): { readonly name: string; readonly body: string }[] {
  const blocks: { name: string; body: string }[] = []
  const re = /@keyframes\s+([\w-]+)\s*\{/g
  let match: RegExpExecArray | null
  while ((match = re.exec(css)) !== null) {
    let depth = 1
    let idx = re.lastIndex
    while (idx < css.length && depth > 0) {
      if (css[idx] === '{') {
        depth++
      } else if (css[idx] === '}') {
        depth--
      }
      idx++
    }
    blocks.push({ name: match[1]!, body: css.slice(re.lastIndex, idx - 1) })
  }
  return blocks
}

function WalnutDeckStatefulHarness({ initial = 'bots' }: { initial?: MinimalSidebarView }) {
  const [view, setView] = useState<MinimalSidebarView>(initial)
  return (
    <MinimalSidebarWalnutDeck
      view={view}
      sessionDoneUnreadCount={33}
      sessionUrgentCount={4}
      botDoneUnreadCount={31}
      botUrgentCount={2}
      workingCount={0}
      workingBadgeStatus={null}
      onSelectView={setView}
    />
  )
}

afterEach(() => {
  cleanup()
  document.documentElement.classList.remove('theme-transition-disabled')
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('MinimalSidebarWalnutDeck Plan C, proportional full-width, and pure-GPU contracts', () => {
  it('renders pure text solid-wood tiles with zero visible count badges while preserving sr-only and aria-label accessibility', () => {
    const { container, rerender } = render(
      <MinimalSidebarWalnutDeck
        view="bots"
        sessionDoneUnreadCount={33}
        sessionUrgentCount={4}
        botDoneUnreadCount={31}
        botUrgentCount={2}
        workingCount={0}
        workingBadgeStatus={null}
        onSelectView={() => {}}
      />
    )

    // Plan C: 0 visible count pills/numbers on painted wood tiles.
    expect(container.querySelectorAll('.orca-ms-walnut-cnt')).toHaveLength(0)
    expect(container.querySelectorAll('[data-walnut-has-count]')).toHaveLength(0)

    const paintedTiles = Array.from(container.querySelectorAll<HTMLElement>('.orca-ms-walnut-tile'))
    expect(paintedTiles).toHaveLength(3)
    expect(paintedTiles.map((tile) => tile.textContent?.trim())).toEqual([
      'Sessions',
      'Bots',
      'Working'
    ])
    for (const tile of paintedTiles) {
      expect(tile.textContent).not.toMatch(/\d/)
    }

    // Accessibility & test compatibility preserved inside hit layer buttons.
    const tabs = screen.getAllByRole('tab')
    expect(tabs).toHaveLength(3)
    expect(tabs[0]?.getAttribute('aria-label')).toBe('Sessions, 33 unread')
    expect(tabs[0]?.querySelector('.orca-ms-view-cnt.sr-only')?.textContent).toBe('33')
    expect(tabs[1]?.getAttribute('aria-label')).toBe('Bots, 31 unread')
    expect(tabs[1]?.querySelector('.orca-ms-view-cnt.sr-only')?.textContent).toBe('31')
    expect(tabs[2]?.getAttribute('aria-label')).toBe('Working, 0 active to follow up')
    expect(tabs[2]?.querySelector('.orca-ms-view-cnt.sr-only')?.textContent).toBe('0')

    rerender(
      <MinimalSidebarWalnutDeck
        view="working"
        sessionDoneUnreadCount={0}
        sessionUrgentCount={0}
        botDoneUnreadCount={0}
        botUrgentCount={0}
        workingCount={14}
        workingBadgeStatus="needs_you"
        isUltraNarrow
        onSelectView={() => {}}
      />
    )
    expect(container.querySelectorAll('.orca-ms-walnut-cnt')).toHaveLength(0)
    expect(
      Array.from(container.querySelectorAll<HTMLElement>('.orca-ms-walnut-tile')).map((tile) =>
        tile.textContent?.trim()
      )
    ).toEqual(['Sessions', 'Bots', 'Working'])
    expect(
      screen.getAllByRole('tab')[2]?.querySelector('.orca-ms-view-cnt.sr-only')?.textContent
    ).toBe('9+')
  })

  it('enforces single-factor proportional scaling, outer-edge perspective bleed, AA contrast tokens, and zero legacy dead styles', () => {
    const viewBarRule = sidebarCss.match(/(?:^|\n)\.orca-ms-view-bar\s*\{([^{}]*)\}/)?.[1] ?? ''
    expect(viewBarRule).toContain('container-type: inline-size;')
    expect(viewBarRule).toContain('width: 100%;')
    expect(viewBarRule).toContain('overflow: visible;')
    expect(sidebarCss).not.toMatch(/\.orca-ms-view-bar\s*\{[^{}]*margin-inline:\s*-/)

    // B3: Single uniform scale factor --walnut-u derives all tile geometry synchronously with no decoupled clamps.
    const deckRule = walnutCss.match(/(?:^|\n)\.orca-ms-walnut-deck\s*\{([^{}]*)\}/)?.[1] ?? ''
    expect(deckRule).toContain('width: 100%;')
    expect(deckRule).toContain('--walnut-u: clamp(0.9px, calc(100cqw / 214), 1.38px);')
    expect(deckRule).toContain('--walnut-tile-w: calc(88 * var(--walnut-u));')
    expect(deckRule).toContain('--walnut-tile-h: calc(32 * var(--walnut-u));')
    expect(deckRule).toContain('--walnut-overlap: calc(29 * var(--walnut-u));')
    expect(deckRule).toContain('--walnut-pitch: calc(59 * var(--walnut-u));')
    expect(deckRule).toContain('--walnut-font-size: calc(11 * var(--walnut-u));')
    expect(deckRule).toContain('--walnut-origin-x: calc((100cqw - 206 * var(--walnut-u)) / 2);')
    expect(deckRule).toContain('--walnut-outer-bleed: clamp(0px, var(--walnut-origin-x), 5px);')
    expect(deckRule).not.toContain('width: 214px')
    expect(deckRule).not.toContain('height: 100px')
    expect(deckRule).toContain('--walnut-well-top: 3px;')

    // B4: Active outer slots expand outward by --walnut-outer-bleed to cover translateZ(10px) projection.
    expect(walnutCss).toContain('left: calc(var(--walnut-origin-x) - var(--walnut-outer-bleed));')
    expect(walnutCss).toContain('width: calc(var(--walnut-tile-w) + var(--walnut-outer-bleed));')

    // B1: Bright ivory label + 0.86 inactive opacity + 0.24 dim for >= 4.5:1 WCAG AA over lightest wood grain.
    const dimRule = walnutCss.match(/(?:^|\n)\.orca-ms-walnut-dim\s*\{([^{}]*)\}/)?.[1] ?? ''
    expect(dimRule).toContain('rgba(12, 7, 4, 0.24)')
    const lblRule = walnutCss.match(/(?:^|\n)\.orca-ms-walnut-lbl\s*\{([^{}]*)\}/)?.[1] ?? ''
    expect(lblRule).toContain('color: #fff8f0;')
    expect(lblRule).toContain('opacity: 0.86;')
    expect(lblRule).not.toMatch(/\btransition\s*:/)

    const grainRule = walnutCss.match(/(?:^|\n)\.orca-ms-walnut-grain\s*\{([^{}]*)\}/)?.[1] ?? ''
    expect(grainRule).toContain('calc(var(--walnut-tile-w) * 110 / 88)')
    expect(grainRule).toContain('calc(var(--walnut-tile-w) * 62 / 88)')

    expect(walnutCss).not.toContain('.orca-ms-walnut-cnt')
    expect(walnutCss).not.toContain(':has(')
    expect(walnutCss).toContain('.theme-transition-disabled .orca-ms-walnut-tile')
    expect(walnutCss).toContain('.theme-transition-disabled .orca-ms-walnut-lbl')
  })

  it('enforces 100% pure-GPU keyframes (including catching var(--x) properly) and 0 layout-property jumps on expose/active transitions', () => {
    const keyframes = extractKeyframesBlocks(walnutCss)
    expect(keyframes.length).toBeGreaterThanOrEqual(21)

    const forbiddenInKeyframes =
      /\bvar\s*\(|\b(?:box-shadow|filter|width|height|top|left|right|bottom|padding|margin|font-size|gap|max-width|letter-spacing|position)\b/i

    // Negative self-check: ensure regex genuinely catches CSS custom properties inside keyframes.
    expect('transform: translate3d(var(--walnut-overlap), 0, 0);').toMatch(forbiddenInKeyframes)

    for (const kf of keyframes) {
      expect(kf.body, `@keyframes ${kf.name} violated pure-GPU rule`).not.toMatch(
        forbiddenInKeyframes
      )
    }

    // State-driven label/face selectors must never mutate layout properties at t=0.
    const stateLabelRules = Array.from(
      walnutCss.matchAll(
        /\.orca-ms-walnut-tile(?:\[data-walnut-expose=[^\]]+\]|\.is-active)[^{]*\.(?:orca-ms-walnut-lbl|orca-ms-walnut-face)\s*\{([^{}]*)\}/g
      )
    )
    expect(stateLabelRules.length).toBeGreaterThanOrEqual(5)
    const forbiddenLayoutProps =
      /\b(?:font-size|padding|gap|max-width|letter-spacing|position)\s*:/i
    for (const match of stateLabelRules) {
      expect(match[1]).not.toMatch(forbiddenLayoutProps)
    }
  })

  it('maps synchronized CSSAnimation label tracks for drawing, sinking, and passive-shifting tiles and collects them in WAAPI', () => {
    // 1 -> 0 (from init-1 / steady-01): slot 0 draws from left, slot 1 sinks to right, slot 2 unchanged.
    const phase10 = {
      kind: 'animating' as const,
      from: 'bots' as const,
      to: 'status' as const,
      priorPrevious: 'status' as const,
      epoch: 1
    }
    expect(resolveTileLabelAnim(phase10, '10', 0, false)).toBe('left-to-active')
    expect(resolveTileLabelAnim(phase10, '10', 1, false)).toBe('active-to-right')
    expect(resolveTileLabelAnim(phase10, '10', 2, false)).toBeUndefined()

    // 0 -> 2 (from init-0): passive slot 1 shifts right -> mid without t=0 jump.
    const phase02 = {
      kind: 'animating' as const,
      from: 'status' as const,
      to: 'working' as const,
      priorPrevious: null,
      epoch: 1
    }
    expect(resolveTileLabelAnim(phase02, '02', 0, false)).toBe('active-to-full')
    expect(resolveTileLabelAnim(phase02, '02', 1, false)).toBe('right-to-mid')
    expect(resolveTileLabelAnim(phase02, '02', 2, false)).toBe('right-to-active')

    // 0 -> 1 (from steady-20): slot 1 draws from mid and passive slot 2 shifts full -> right.
    const phase01From20 = {
      kind: 'animating' as const,
      from: 'status' as const,
      to: 'bots' as const,
      priorPrevious: 'working' as const,
      epoch: 2
    }
    expect(resolveTileLabelAnim(phase01From20, '01', 0, false)).toBe('active-to-left')
    expect(resolveTileLabelAnim(phase01From20, '01', 1, false)).toBe('mid-to-active')
    expect(resolveTileLabelAnim(phase01From20, '01', 2, false)).toBe('full-to-right')

    // Reduced / theme-disabled returns undefined for all slots.
    expect(resolveTileLabelAnim(phase10, '10', 0, true)).toBeUndefined()

    // WAAPI collector includes label CSSAnimations alongside tile draw/sink animations.
    const fakeDeck = document.createElement('div')
    Object.defineProperty(fakeDeck, 'getAnimations', {
      configurable: true,
      value: () => [
        { animationName: 'orca-ms-walnut-draw-left' },
        { animationName: 'orca-ms-walnut-sink-mid' },
        { animationName: 'orca-ms-walnut-lbl-draw-from-left' },
        { animationName: 'orca-ms-walnut-lbl-sink-to-right' },
        { animationName: 'unrelated-fade' }
      ]
    })
    expect(
      getWalnutAnimations(fakeDeck).map((a) => ('animationName' in a ? a.animationName : ''))
    ).toEqual([
      'orca-ms-walnut-draw-left',
      'orca-ms-walnut-sink-mid',
      'orca-ms-walnut-lbl-draw-from-left',
      'orca-ms-walnut-lbl-sink-to-right'
    ])
  })

  it('settles immediately with 0 timers when .theme-transition-disabled is active before or during a view switch', async () => {
    vi.useFakeTimers()
    const { container } = render(<WalnutDeckStatefulHarness initial="bots" />)
    const deck = container.querySelector<HTMLElement>('.orca-ms-walnut-deck')!
    const tabs = screen.getAllByRole('tab')

    // Case 1: Theme transition already active before click -> 0ms instant steady settle.
    document.documentElement.classList.add('theme-transition-disabled')
    fireEvent.click(tabs[0]!)
    expect(deck.getAttribute('data-walnut-phase')).toBe('steady')
    expect(deck.getAttribute('data-walnut-state')).toBe('steady-10')
    expect(deck.getAttribute('data-walnut-motion')).toBe('reduced')
    expect(deck.querySelector('[data-walnut-lbl-anim]')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)

    // Removing class 2 frames later must not replay the settled transition.
    document.documentElement.classList.remove('theme-transition-disabled')
    expect(deck.getAttribute('data-walnut-phase')).toBe('steady')
    expect(deck.getAttribute('data-walnut-state')).toBe('steady-10')

    // Case 2: Theme switches mid-flight -> MutationObserver settles in-flight deck to steady immediately.
    fireEvent.click(tabs[2]!)
    expect(deck.getAttribute('data-walnut-phase')).toBe('animating')
    expect(deck.getAttribute('data-walnut-state')).toBe('02')
    expect(
      deck.querySelector('.orca-ms-walnut-tile.is-slot-2')?.getAttribute('data-walnut-lbl-anim')
    ).toBe('right-to-active')

    await act(async () => {
      document.documentElement.classList.add('theme-transition-disabled')
      await Promise.resolve()
    })
    expect(deck.getAttribute('data-walnut-phase')).toBe('steady')
    expect(deck.getAttribute('data-walnut-state')).toBe('steady-02')
    expect(deck.querySelector('[data-walnut-lbl-anim]')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('marks data-walnut-draw-front="1" exclusively on the 4 B8 history paths and keeps non-B8 paths on back draw', () => {
    vi.useFakeTimers()

    const runScenario = (
      initial: MinimalSidebarView,
      setupClicks: readonly (0 | 1 | 2)[],
      targetClick: 0 | 1 | 2
    ) => {
      const { container, unmount } = render(<WalnutDeckStatefulHarness initial={initial} />)
      const deck = container.querySelector<HTMLElement>('.orca-ms-walnut-deck')!
      const tabs = screen.getAllByRole('tab')
      for (const slot of setupClicks) {
        fireEvent.click(tabs[slot]!)
        act(() => {
          vi.advanceTimersByTime(1200)
        })
      }
      const beforeState = deck.getAttribute('data-walnut-state')
      fireEvent.click(tabs[targetClick]!)
      const activeState = deck.getAttribute('data-walnut-state')
      const frontFlags = [0, 1, 2].map((s) =>
        deck
          .querySelector(`.orca-ms-walnut-tile.is-slot-${s}`)
          ?.getAttribute('data-walnut-draw-front')
      )
      act(() => {
        vi.advanceTimersByTime(1200)
      })
      const settledFlags = [0, 1, 2].map((s) =>
        deck
          .querySelector(`.orca-ms-walnut-tile.is-slot-${s}`)
          ?.getAttribute('data-walnut-draw-front')
      )
      unmount()
      return { beforeState, activeState, frontFlags, settledFlags }
    }

    // All 4 B8 paths (+ init-0 / init-2 equivalents): prior z=6 drawing tile gets data-walnut-draw-front="1".
    expect(runScenario('status', [], 1)).toEqual({
      beforeState: 'init-0',
      activeState: '01',
      frontFlags: [null, '1', null],
      settledFlags: [null, null, null]
    })
    expect(runScenario('bots', [0], 1)).toEqual({
      beforeState: 'steady-10',
      activeState: '01',
      frontFlags: [null, '1', null],
      settledFlags: [null, null, null]
    })
    expect(runScenario('bots', [2], 1)).toEqual({
      beforeState: 'steady-12',
      activeState: '21',
      frontFlags: [null, '1', null],
      settledFlags: [null, null, null]
    })
    expect(runScenario('working', [0], 2)).toEqual({
      beforeState: 'steady-20',
      activeState: '02',
      frontFlags: [null, null, '1'],
      settledFlags: [null, null, null]
    })
    expect(runScenario('working', [], 0)).toEqual({
      beforeState: 'init-2',
      activeState: '20',
      frontFlags: ['1', null, null],
      settledFlags: [null, null, null]
    })
    expect(runScenario('status', [2], 0)).toEqual({
      beforeState: 'steady-02',
      activeState: '20',
      frontFlags: ['1', null, null],
      settledFlags: [null, null, null]
    })

    // Non-B8 paths: prior z=5 back draw tile (and 10/12 non-overlapping draws) must NOT get data-walnut-draw-front.
    for (const [initial, setup, target, expectedBefore, expectedActive] of [
      ['working', [0], 1, 'steady-20', '01'],
      ['bots', [0], 2, 'steady-10', '02'],
      ['bots', [2], 0, 'steady-12', '20'],
      ['status', [2], 1, 'steady-02', '21'],
      ['bots', [], 0, 'init-1', '10'],
      ['bots', [], 2, 'init-1', '12']
    ] as const) {
      expect(runScenario(initial, setup, target)).toEqual({
        beforeState: expectedBefore,
        activeState: expectedActive,
        frontFlags: [null, null, null],
        settledFlags: [null, null, null]
      })
    }
  })

  it('keeps sink 23.5%..100% at z=7 and layers pure-GPU z-draw-front (z=6 -> z=12) cleanly for WAAPI reverse sync', () => {
    const keyframes = new Map(extractKeyframesBlocks(walnutCss).map((k) => [k.name, k.body]))

    const zFrontBody = keyframes.get('orca-ms-walnut-z-draw-front')
    expect(zFrontBody).toBeDefined()
    expect(zFrontBody).toMatch(/0%,\s*49\.7%\s*\{\s*z-index:\s*6;\s*\}/)
    expect(zFrontBody).toMatch(/51%,\s*100%\s*\{\s*z-index:\s*12;\s*\}/)
    expect(zFrontBody).not.toMatch(/\bvar\s*\(|\b(?:box-shadow|filter|width|height|top|left)\b/i)

    for (const sinkName of [
      'orca-ms-walnut-sink-left',
      'orca-ms-walnut-sink-mid',
      'orca-ms-walnut-sink-right'
    ]) {
      const body = keyframes.get(sinkName)
      expect(body, `${sinkName} missing`).toBeDefined()
      expect(body).toMatch(/22\.5%\s*\{[^}]*z-index:\s*10;/)
      expect(body).toMatch(/23\.5%\s*\{[^}]*z-index:\s*7;/)
      expect(body).toMatch(/46%,\s*100%\s*\{[^}]*z-index:\s*7;/)
      expect(body).not.toMatch(/z-index:\s*6;/)
    }

    // Verify selector wiring covers all 4 B8 state/slot combinations with 1020ms linear both.
    expect(walnutCss).toMatch(
      /\[data-walnut-state='20'\]\s+\.orca-ms-walnut-tile\.is-slot-0\[data-walnut-draw-front='1'\]\s*\{[^}]*orca-ms-walnut-draw-left 1020ms linear both,\s*orca-ms-walnut-z-draw-front 1020ms linear both;/
    )
    expect(walnutCss).toMatch(
      /\[data-walnut-state='01'\]\s+\.orca-ms-walnut-tile\.is-slot-1\[data-walnut-draw-front='1'\],\s*\.orca-ms-walnut-deck\[data-walnut-state='21'\]\s+\.orca-ms-walnut-tile\.is-slot-1\[data-walnut-draw-front='1'\]\s*\{[^}]*orca-ms-walnut-draw-mid 1020ms linear both,\s*orca-ms-walnut-z-draw-front 1020ms linear both;/
    )
    expect(walnutCss).toMatch(
      /\[data-walnut-state='02'\]\s+\.orca-ms-walnut-tile\.is-slot-2\[data-walnut-draw-front='1'\]\s*\{[^}]*orca-ms-walnut-draw-right 1020ms linear both,\s*orca-ms-walnut-z-draw-front 1020ms linear both;/
    )

    // Verify WAAPI collector captures orca-ms-walnut-z-draw-front alongside draw/sink/lbl tracks.
    const fakeDeck = document.createElement('div')
    Object.defineProperty(fakeDeck, 'getAnimations', {
      configurable: true,
      value: () => [
        { animationName: 'orca-ms-walnut-draw-mid' },
        { animationName: 'orca-ms-walnut-z-draw-front' },
        { animationName: 'orca-ms-walnut-sink-left' },
        { animationName: 'orca-ms-walnut-lbl-draw-from-right' }
      ]
    })
    expect(
      getWalnutAnimations(fakeDeck).map((a) => ('animationName' in a ? a.animationName : ''))
    ).toContain('orca-ms-walnut-z-draw-front')
  })
})
