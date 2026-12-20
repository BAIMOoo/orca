// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { MinimalSidebarWalnutDeck } from '../MinimalSidebarWalnutDeck'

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

afterEach(() => {
  cleanup()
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

  it('enforces proportional cqw full-width geometry, zero top gap, isotropic wood grain, and zero legacy dead styles', () => {
    const viewBarRule = sidebarCss.match(/(?:^|\n)\.orca-ms-view-bar\s*\{([^{}]*)\}/)?.[1] ?? ''
    expect(viewBarRule).toContain('container-type: inline-size;')
    expect(viewBarRule).toContain('width: 100%;')
    expect(viewBarRule).toContain('overflow: visible;')
    expect(sidebarCss).not.toMatch(/\.orca-ms-view-bar\s*\{[^{}]*margin-inline:\s*-/)

    const deckRule = walnutCss.match(/(?:^|\n)\.orca-ms-walnut-deck\s*\{([^{}]*)\}/)?.[1] ?? ''
    expect(deckRule).toContain('width: 100%;')
    expect(deckRule).toContain('100cqw')
    expect(deckRule).not.toContain('width: 214px')
    expect(deckRule).not.toContain('height: 100px')
    expect(deckRule).toContain('--walnut-well-top: 3px;')

    const grainRule = walnutCss.match(/(?:^|\n)\.orca-ms-walnut-grain\s*\{([^{}]*)\}/)?.[1] ?? ''
    expect(grainRule).toContain('calc(var(--walnut-tile-w) * 110 / 88)')
    expect(grainRule).toContain('calc(var(--walnut-tile-w) * 62 / 88)')

    expect(walnutCss).not.toContain('.orca-ms-walnut-cnt')
    expect(walnutCss).not.toContain(':has(')
    expect(walnutCss).toContain('.theme-transition-disabled .orca-ms-walnut-lbl')
  })

  it('enforces 100% pure-GPU keyframes (0 var, 0 box-shadow, 0 filter, 0 layout animations) and 0 layout-property jumps on expose/active transitions', () => {
    const keyframes = extractKeyframesBlocks(walnutCss)
    expect(keyframes.length).toBeGreaterThanOrEqual(10)

    const forbiddenInKeyframes =
      /\b(?:var\(|box-shadow|filter|width|height|top|left|right|bottom|padding|margin|font-size|gap|max-width|letter-spacing|position)\b/i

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
})
