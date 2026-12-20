// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { useState } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MinimalSidebarViewStage } from '../MinimalSidebarViewStage'
import { MinimalSidebarWalnutDeck } from '../MinimalSidebarWalnutDeck'
import type { MinimalSidebarView } from '../minimal-sidebar-types'
import {
  WALNUT_Z_DRAW_SWAP_MS,
  WALNUT_Z_SINK_SWAP_MS,
  getWalnutAnimations,
  isWalnutDrawFront
} from '../minimal-sidebar-walnut-deck'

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

function WalnutDeckStatefulHarness({
  initial = 'bots',
  sessionUnread = 33
}: {
  initial?: MinimalSidebarView
  sessionUnread?: number
}) {
  const [view, setView] = useState<MinimalSidebarView>(initial)
  return (
    <MinimalSidebarWalnutDeck
      view={view}
      sessionDoneUnreadCount={sessionUnread}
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

describe('MinimalSidebarWalnutDeck Scheme 1 faithful arc, pure-GPU split, and viewport-bounded stage', () => {
  it('renders pure text solid-wood dual-layer tiles with zero visible count badges while preserving sr-only and aria-label accessibility', () => {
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

    expect(container.querySelectorAll('.orca-ms-walnut-cnt')).toHaveLength(0)
    expect(container.querySelectorAll('[data-walnut-has-count]')).toHaveLength(0)
    expect(container.querySelectorAll('[data-walnut-expose]')).toHaveLength(0)
    expect(container.querySelectorAll('[data-walnut-lbl-anim]')).toHaveLength(0)

    const paintedSlots = Array.from(
      container.querySelectorAll<HTMLElement>('.orca-ms-walnut-slot.orca-ms-walnut-tile')
    )
    expect(paintedSlots).toHaveLength(3)
    expect(container.querySelectorAll('.orca-ms-walnut-body')).toHaveLength(3)
    expect(paintedSlots.map((slot) => slot.textContent?.trim())).toEqual([
      'Sessions',
      'Bots',
      'Working'
    ])
    for (const slot of paintedSlots) {
      expect(slot.textContent).not.toMatch(/\d/)
      expect(
        slot.querySelector(':scope > .orca-ms-walnut-body > .orca-ms-walnut-face')
      ).toBeTruthy()
    }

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
    expect(
      screen.getAllByRole('tab')[2]?.querySelector('.orca-ms-view-cnt.sr-only')?.textContent
    ).toBe('9+')
  })

  it('enforces Scheme 1 79u/63.5u/15.5u geometry, outer-slot flat stacking, AA contrast tokens, and 110/79 grain ratio', () => {
    const viewBarRule = sidebarCss.match(/(?:^|\n)\.orca-ms-view-bar\s*\{([^{}]*)\}/)?.[1] ?? ''
    expect(viewBarRule).toContain('container-type: inline-size;')
    expect(viewBarRule).toContain('width: 100%;')
    expect(viewBarRule).toContain('overflow: visible;')
    expect(sidebarCss).not.toMatch(/\.orca-ms-view-bar\s*\{[^{}]*margin-inline:\s*-/)

    const deckRule = walnutCss.match(/(?:^|\n)\.orca-ms-walnut-deck\s*\{([^{}]*)\}/)?.[1] ?? ''
    expect(deckRule).toContain('width: 100%;')
    expect(deckRule).toContain('--walnut-u: clamp(0.9px, calc(100cqw / 214), 1.24px);')
    expect(deckRule).toContain('--walnut-tile-w: calc(79 * var(--walnut-u));')
    expect(deckRule).toContain('--walnut-tile-h: calc(32 * var(--walnut-u));')
    expect(deckRule).toContain('--walnut-pitch: calc(63.5 * var(--walnut-u));')
    expect(deckRule).toContain('--walnut-overlap: calc(15.5 * var(--walnut-u));')
    expect(deckRule).toContain('--walnut-font-size: calc(11 * var(--walnut-u));')
    expect(deckRule).toContain('--walnut-origin-x: calc((100cqw - 206 * var(--walnut-u)) / 2);')
    expect(deckRule).toContain('--walnut-outer-bleed: clamp(0px, var(--walnut-origin-x), 5px);')
    expect(deckRule).toContain('--walnut-well-top: 3px;')
    expect(deckRule).not.toContain('perspective')

    // Outer slot must never set transform, will-change: transform, or preserve-3d.
    const slotRule = walnutCss.match(/(?:^|\n)\.orca-ms-walnut-slot\s*\{([^{}]*)\}/)?.[1] ?? ''
    expect(slotRule).not.toMatch(/\btransform\b|\bwill-change\b|\bpreserve-3d\b/i)
    expect(walnutCss).not.toMatch(/\bpreserve-3d\b/i)

    const bodyRule = walnutCss.match(/(?:^|\n)\.orca-ms-walnut-body\s*\{([^{}]*)\}/)?.[1] ?? ''
    expect(bodyRule).toContain('will-change: transform;')

    // Active outer slots expand outward by --walnut-outer-bleed.
    expect(walnutCss).toContain('left: calc(var(--walnut-origin-x) - var(--walnut-outer-bleed));')
    expect(walnutCss).toContain('width: calc(var(--walnut-tile-w) + var(--walnut-outer-bleed));')

    // WCAG AA >= 4.5:1 label + dim tokens preserved.
    const dimRule = walnutCss.match(/(?:^|\n)\.orca-ms-walnut-dim\s*\{([^{}]*)\}/)?.[1] ?? ''
    expect(dimRule).toContain('rgba(12, 7, 4, 0.24)')
    const lblRule = walnutCss.match(/(?:^|\n)\.orca-ms-walnut-lbl\s*\{([^{}]*)\}/)?.[1] ?? ''
    expect(lblRule).toContain('color: #fff8f0;')
    expect(lblRule).toContain('opacity: 0.86;')
    expect(lblRule).toContain('transform: translate3d(0%, -14%, 0);')
    expect(lblRule).not.toMatch(/\bscale\s*\(|\btransition\s*:/)

    const grainRule = walnutCss.match(/(?:^|\n)\.orca-ms-walnut-grain\s*\{([^{}]*)\}/)?.[1] ?? ''
    expect(grainRule).toContain('calc(var(--walnut-tile-w) * 110 / 79)')
    expect(grainRule).toContain('calc(var(--walnut-tile-w) * 62 / 79)')

    expect(walnutCss).not.toContain('.orca-ms-walnut-cnt')
    expect(walnutCss).not.toContain(':has(')
    expect(walnutCss).toContain('.theme-transition-disabled .orca-ms-walnut-body')
    expect(walnutCss).toContain('.theme-transition-disabled .orca-ms-walnut-lbl')
  })

  it('enforces 100% pure-GPU keyframes (0 z-index, 0 var, 0 horizontal label drift) and faithful 11-point C2 right-hand arc peaks', () => {
    const keyframes = extractKeyframesBlocks(walnutCss)
    const byName = new Map(keyframes.map((k) => [k.name, k.body]))
    expect(keyframes).toHaveLength(14)

    const forbiddenInKeyframes =
      /\bz-index\b|\bvar\s*\(|\b(?:box-shadow|filter|width|height|top|left|right|bottom|padding|margin|font-size|gap|max-width|letter-spacing|position)\b/i

    // Negative self-check for both z-index and var().
    expect('z-index: 12;').toMatch(forbiddenInKeyframes)
    expect('transform: translate3d(var(--walnut-overlap), 0, 0);').toMatch(forbiddenInKeyframes)

    for (const kf of keyframes) {
      expect(kf.body, `@keyframes ${kf.name} violated pure-GPU rule`).not.toMatch(
        forbiddenInKeyframes
      )
    }

    // Scheme 1 faithful 11-point C2 peaks + perspective(440px) inside body keyframes.
    for (const name of [
      'orca-ms-walnut-draw-left',
      'orca-ms-walnut-draw-mid',
      'orca-ms-walnut-draw-right'
    ]) {
      const body = byName.get(name)!
      expect(body).toContain('perspective(440px)')
      expect(body).toContain('-132.81%')
      expect(body).toContain('32.7px')
      expect(body).toContain('rotateX(-4.7deg)')
    }
    expect(byName.get('orca-ms-walnut-draw-left')).toContain('rotateZ(3.3deg)')

    // Exactly 2 pure vertical ease label keyframes (-14% <-> 0%), zero shift/scale/X drift.
    const lblKeyframes = keyframes.filter((k) => k.name.includes('-lbl-'))
    expect(lblKeyframes.map((k) => k.name).sort()).toEqual([
      'orca-ms-walnut-lbl-draw',
      'orca-ms-walnut-lbl-sink'
    ])
    for (const kf of lblKeyframes) {
      expect(kf.body).not.toMatch(/\bscale\s*\(/i)
      expect(kf.body).not.toMatch(/translate3d\(\s*-?[1-9]/)
      expect(kf.body).toContain('translate3d(0%, -14%, 0)')
      expect(kf.body).toContain('translate3d(0%, 0%, 0)')
    }
    expect(walnutCss).toContain('animation: orca-ms-walnut-lbl-draw 1020ms ease both;')
    expect(walnutCss).toContain('animation: orca-ms-walnut-lbl-sink 1020ms ease both;')
  })

  it('syncs discrete data-walnut-z-stage at 235ms/513ms across 1x, -3x reverse, +3x drain, badge re-renders, and body animationend bubbling', async () => {
    vi.useFakeTimers()
    let nowMs = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => nowMs)

    const { container, rerender } = render(
      <WalnutDeckStatefulHarness initial="status" sessionUnread={33} />
    )
    const deck = container.querySelector<HTMLElement>('.orca-ms-walnut-deck')!
    const tabs = screen.getAllByRole('tab')

    // Normal 1x: pre (0..234ms) -> mid (235..512ms) -> post (513..1020ms) -> cleared on settle.
    fireEvent.click(tabs[1]!)
    expect(deck.getAttribute('data-walnut-state')).toBe('01')
    expect(deck.getAttribute('data-walnut-z-stage')).toBe('pre')

    act(() => {
      nowMs += WALNUT_Z_SINK_SWAP_MS - 1
      vi.advanceTimersByTime(WALNUT_Z_SINK_SWAP_MS - 1)
    })
    expect(deck.getAttribute('data-walnut-z-stage')).toBe('pre')

    act(() => {
      nowMs += 1
      vi.advanceTimersByTime(1)
    })
    expect(deck.getAttribute('data-walnut-z-stage')).toBe('mid')

    act(() => {
      nowMs += WALNUT_Z_DRAW_SWAP_MS - WALNUT_Z_SINK_SWAP_MS
      vi.advanceTimersByTime(WALNUT_Z_DRAW_SWAP_MS - WALNUT_Z_SINK_SWAP_MS)
    })
    expect(deck.getAttribute('data-walnut-z-stage')).toBe('post')

    // Unrelated prop re-render mid-flight must NOT clobber data-walnut-z-stage back to pre.
    rerender(<WalnutDeckStatefulHarness initial="status" sessionUnread={34} />)
    expect(deck.getAttribute('data-walnut-z-stage')).toBe('post')

    // Inner .orca-ms-walnut-body animationend bubbles to slot and settles cleanly.
    const slot1Body = deck.querySelector<HTMLElement>(
      '.orca-ms-walnut-slot.is-slot-1 .orca-ms-walnut-body'
    )!
    const bodyEnd = new Event('animationend', { bubbles: true })
    Object.defineProperty(bodyEnd, 'animationName', { value: 'orca-ms-walnut-draw-mid' })
    act(() => {
      slot1Body.dispatchEvent(bodyEnd)
    })
    expect(deck.getAttribute('data-walnut-phase')).toBe('steady')
    expect(deck.getAttribute('data-walnut-state')).toBe('steady-01')
    expect(deck.getAttribute('data-walnut-z-stage')).toBeNull()

    // Mid-flight reverse (-3x from 355ms in 'mid'): flips back mid -> pre at (355 - 235) / 3 = 40ms.
    let anims: {
      animationName: string
      currentTime: number
      playbackRate: number
      playState: AnimationPlayState
      finished: Promise<void>
      play: () => void
    }[] = []
    Object.defineProperty(deck, 'getAnimations', {
      configurable: true,
      value: () => anims
    })
    let resolveRev!: () => void
    const revAnim: (typeof anims)[number] = {
      animationName: 'orca-ms-walnut-draw-right',
      currentTime: 0,
      playbackRate: 1,
      playState: 'running',
      finished: new Promise<void>((res) => {
        resolveRev = res
      }),
      play() {}
    }
    anims = [revAnim]
    fireEvent.click(tabs[2]!)
    expect(deck.getAttribute('data-walnut-state')).toBe('12')
    act(() => {
      nowMs += 355
      revAnim.currentTime = 355
      vi.advanceTimersByTime(355)
    })
    expect(deck.getAttribute('data-walnut-z-stage')).toBe('mid')

    fireEvent.click(tabs[1]!)
    expect(revAnim.playbackRate).toBe(-3)
    expect(deck.getAttribute('data-walnut-z-stage')).toBe('mid')
    act(() => {
      vi.advanceTimersByTime(40)
    })
    expect(deck.getAttribute('data-walnut-z-stage')).toBe('pre')

    await act(async () => {
      revAnim.currentTime = 0
      resolveRev()
      await Promise.resolve()
    })
    expect(deck.getAttribute('data-walnut-phase')).toBe('cooldown')
    expect(deck.getAttribute('data-walnut-z-stage')).toBeNull()
    act(() => {
      vi.advanceTimersByTime(32)
    })
    expect(deck.getAttribute('data-walnut-phase')).toBe('steady')

    // Post-cutoff (+3x from 504ms in 'mid'): flips mid -> post at (513 - 504) / 3 = 3ms.
    let resolveFwd!: () => void
    const fwdAnim: (typeof anims)[number] = {
      animationName: 'orca-ms-walnut-draw-right',
      currentTime: 0,
      playbackRate: 1,
      playState: 'running',
      finished: new Promise<void>((res) => {
        resolveFwd = res
      }),
      play() {}
    }
    anims = [fwdAnim]
    fireEvent.click(tabs[2]!)
    act(() => {
      nowMs += 504
      fwdAnim.currentTime = 504
      vi.advanceTimersByTime(504)
    })
    expect(deck.getAttribute('data-walnut-z-stage')).toBe('mid')
    fireEvent.click(tabs[0]!)
    expect(fwdAnim.playbackRate).toBe(3)
    act(() => {
      vi.advanceTimersByTime(3)
    })
    expect(deck.getAttribute('data-walnut-z-stage')).toBe('post')
    await act(async () => {
      fwdAnim.currentTime = 1020
      resolveFwd()
      await Promise.resolve()
    })
    expect(deck.getAttribute('data-walnut-z-stage')).toBeNull()

    // WAAPI collector includes pure-GPU body + label + shadow + dim tracks.
    const fakeDeck = document.createElement('div')
    Object.defineProperty(fakeDeck, 'getAnimations', {
      configurable: true,
      value: () => [
        { animationName: 'orca-ms-walnut-draw-left' },
        { animationName: 'orca-ms-walnut-sink-mid' },
        { animationName: 'orca-ms-walnut-lbl-draw' },
        { animationName: 'orca-ms-walnut-lbl-sink' },
        { animationName: 'unrelated-fade' }
      ]
    })
    expect(
      getWalnutAnimations(fakeDeck).map((a) => ('animationName' in a ? a.animationName : ''))
    ).toEqual([
      'orca-ms-walnut-draw-left',
      'orca-ms-walnut-sink-mid',
      'orca-ms-walnut-lbl-draw',
      'orca-ms-walnut-lbl-sink'
    ])
  })

  it('settles immediately with 0 timers when .theme-transition-disabled is active before or during a view switch', async () => {
    vi.useFakeTimers()
    const { container } = render(<WalnutDeckStatefulHarness initial="bots" />)
    const deck = container.querySelector<HTMLElement>('.orca-ms-walnut-deck')!
    const tabs = screen.getAllByRole('tab')

    document.documentElement.classList.add('theme-transition-disabled')
    fireEvent.click(tabs[0]!)
    expect(deck.getAttribute('data-walnut-phase')).toBe('steady')
    expect(deck.getAttribute('data-walnut-state')).toBe('steady-10')
    expect(deck.getAttribute('data-walnut-motion')).toBe('reduced')
    expect(deck.getAttribute('data-walnut-z-stage')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)

    document.documentElement.classList.remove('theme-transition-disabled')
    expect(deck.getAttribute('data-walnut-phase')).toBe('steady')
    expect(deck.getAttribute('data-walnut-state')).toBe('steady-10')

    fireEvent.click(tabs[2]!)
    expect(deck.getAttribute('data-walnut-phase')).toBe('animating')
    expect(deck.getAttribute('data-walnut-state')).toBe('02')
    expect(deck.getAttribute('data-walnut-z-stage')).toBe('pre')

    await act(async () => {
      document.documentElement.classList.add('theme-transition-disabled')
      await Promise.resolve()
    })
    expect(deck.getAttribute('data-walnut-phase')).toBe('steady')
    expect(deck.getAttribute('data-walnut-state')).toBe('steady-02')
    expect(deck.getAttribute('data-walnut-z-stage')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('marks data-walnut-draw-front="1" exclusively on the 4 B8 history paths and keeps non-B8 paths on back draw', () => {
    vi.useFakeTimers()

    expect(
      isWalnutDrawFront(
        { kind: 'animating', from: 'status', to: 'bots', priorPrevious: null, epoch: 1 },
        1,
        true
      )
    ).toBe(false)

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
          .querySelector(`.orca-ms-walnut-slot.is-slot-${s}`)
          ?.getAttribute('data-walnut-draw-front')
      )
      act(() => {
        vi.advanceTimersByTime(1200)
      })
      const settledFlags = [0, 1, 2].map((s) =>
        deck
          .querySelector(`.orca-ms-walnut-slot.is-slot-${s}`)
          ?.getAttribute('data-walnut-draw-front')
      )
      unmount()
      return { beforeState, activeState, frontFlags, settledFlags }
    }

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

  it('bounds t=690ms stage cascade scan to viewport rows and terminates immediately past viewport bottom on 45-row lists', () => {
    vi.useFakeTimers()
    const rows = Array.from({ length: 45 }, (_, idx) => (
      <div key={idx} className="orca-ms-row" data-row-idx={idx}>
        Row {idx}
      </div>
    ))
    const stageView = render(
      <MinimalSidebarViewStage
        activeView="status"
        isScrolled={false}
        isDragging={false}
        query=""
        onQueryChange={() => {}}
        onScrollToTop={() => {}}
      >
        <div className="orca-ms-split-single">{rows}</div>
      </MinimalSidebarViewStage>
    )

    stageView.rerender(
      <MinimalSidebarViewStage
        activeView="bots"
        isScrolled={false}
        isDragging={false}
        query=""
        onQueryChange={() => {}}
        onScrollToTop={() => {}}
      >
        <div className="orca-ms-split-single">{rows}</div>
      </MinimalSidebarViewStage>
    )

    const measuredIndices: number[] = []
    const scrollViewport = stageView.container.querySelector<HTMLElement>('.orca-ms-split-single')!
    vi.spyOn(scrollViewport, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 260, 300))
    const rowEls = Array.from(stageView.container.querySelectorAll<HTMLElement>('.orca-ms-row'))
    rowEls.forEach((el, idx) => {
      vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => {
        measuredIndices.push(idx)
        // Rows 0..9 sit in [100, 400); row 10 starts at y=400 (past viewport bottom).
        return new DOMRect(0, 100 + idx * 30, 260, 28)
      })
    })

    act(() => {
      vi.advanceTimersByTime(690)
    })

    // Measured rows 0..10 (stops immediately on row 10 >= viewport bottom); rows 11..44 untouched!
    expect(measuredIndices).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(rowEls.slice(0, 6).map((el) => el.getAttribute('data-ms-stagger'))).toEqual([
      '0',
      '1',
      '2',
      '3',
      '4',
      '5'
    ])
    expect(rowEls.slice(6, 10).map((el) => el.getAttribute('data-ms-stagger'))).toEqual([
      'rest',
      'rest',
      'rest',
      'rest'
    ])
    for (const offscreenRow of rowEls.slice(10)) {
      expect(offscreenRow.getAttribute('data-ms-stagger')).toBeNull()
      expect(offscreenRow.inert).toBe(false)
    }
  })
})
