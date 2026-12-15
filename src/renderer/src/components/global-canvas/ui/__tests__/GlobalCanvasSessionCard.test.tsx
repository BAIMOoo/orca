// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GlobalCanvasSessionCard } from '../GlobalCanvasSessionCard'
import type { CanvasSessionCardModel } from '../global-canvas-ui-types'
import { makeSessionCard, TEST_NOW } from './canvas-test-data'

const COMPONENTS_CSS = readFileSync(
  resolve(import.meta.dirname, '../global-canvas-components.css'),
  'utf8'
)

function cssBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css)
  return match?.[1] ?? ''
}

afterEach(() => {
  cleanup()
})

function renderCard(
  overrides: Partial<CanvasSessionCardModel> & { rowKey: string },
  extra: {
    groupingMode?: 'host' | 'project'
    onOpenQuickPeek?: (rowKey: string) => void
    onOpenFullConversation?: (rowKey: string) => void
    onSettleCard?: (rowKey: string) => void
    onTuckToTray?: (rowKey: string) => void
  } = {}
) {
  const card = makeSessionCard(overrides)
  const onOpenQuickPeek = extra.onOpenQuickPeek ?? vi.fn()
  const onOpenFullConversation = extra.onOpenFullConversation ?? vi.fn()
  const onSettleCard = extra.onSettleCard ?? vi.fn()
  const onTuckToTray = extra.onTuckToTray ?? vi.fn()

  const view = render(
    <GlobalCanvasSessionCard
      card={card}
      position={{ x: 20, y: 40 }}
      dragOffset={null}
      groupingMode={extra.groupingMode ?? 'host'}
      isSelected={false}
      isDragging={false}
      isFocusPing={false}
      now={TEST_NOW}
      shouldSuppressClick={() => false}
      onPointerDownDrag={vi.fn()}
      onHoverCard={vi.fn()}
      onOpenQuickPeek={onOpenQuickPeek}
      onOpenFullConversation={onOpenFullConversation}
      onSettleCard={onSettleCard}
      onTuckToTray={onTuckToTray}
    />
  )

  return { ...view, onOpenQuickPeek, onOpenFullConversation, onSettleCard, onTuckToTray }
}

describe('GlobalCanvasSessionCard', () => {
  it('renders purple Check icon (not a dot) for settled cards and gates Ctx badge at >= 75% (gc-1b-settled-purple-check)', () => {
    const settledView = renderCard({
      rowKey: 's-settled',
      title: 'Settled task',
      visualState: 'settled',
      canSettle: false,
      contextUsagePercent: 74
    })
    const settledCard = settledView.container.querySelector('[data-session-card="s-settled"]')!
    const settledSymbol = settledCard.querySelector('.orca-gc-dot.is-settled')
    expect(settledSymbol).toBeTruthy()
    expect(settledSymbol?.getAttribute('data-settled-symbol')).toBe('check')
    expect(settledSymbol?.querySelector('svg.orca-gc-settled-check')).toBeTruthy()
    expect(settledCard.querySelector('[data-ctx-badge]')).toBeNull()
    expect(settledCard.querySelector('[data-card-settle-btn]')).toBeNull()

    cleanup()

    const needsYouView = renderCard({
      rowKey: 's-need',
      title: 'Waiting for review',
      visualState: 'needs_you',
      canSettle: false,
      contextUsagePercent: 75
    })
    const needCard = needsYouView.container.querySelector('[data-session-card="s-need"]')!
    const needSymbol = needCard.querySelector('.orca-gc-dot.is-needs-you')
    expect(needSymbol).toBeTruthy()
    expect(needSymbol?.getAttribute('data-settled-symbol')).toBeNull()
    expect(needSymbol?.querySelector('svg.orca-gc-settled-check')).toBeNull()
    expect(needCard.querySelector('[data-ctx-badge]')?.textContent).toBe('Ctx 75%')

    cleanup()

    const nullCtxView = renderCard({
      rowKey: 's-null-ctx',
      visualState: 'idle',
      contextUsagePercent: null
    })
    expect(nullCtxView.container.querySelector('[data-ctx-badge]')).toBeNull()

    cleanup()

    const zeroCtxView = renderCard({
      rowKey: 's-zero-ctx',
      visualState: 'working',
      contextUsagePercent: 0
    })
    expect(zeroCtxView.container.querySelector('[data-ctx-badge]')).toBeNull()
  })

  it('opens Quick Peek on single click without altering state and opens full conversation on double click', () => {
    const view = renderCard({
      rowKey: 's-done',
      title: 'Ready to review',
      visualState: 'done_unread',
      canSettle: true
    })
    const cardEl = view.container.querySelector<HTMLElement>('[data-session-card="s-done"]')!

    fireEvent.click(cardEl)
    expect(view.onOpenQuickPeek).toHaveBeenCalledTimes(1)
    expect(view.onOpenQuickPeek).toHaveBeenCalledWith('s-done')
    expect(view.onSettleCard).not.toHaveBeenCalled()

    fireEvent.doubleClick(cardEl)
    expect(view.onOpenFullConversation).toHaveBeenCalledTimes(1)
    expect(view.onOpenFullConversation).toHaveBeenCalledWith('s-done')
  })

  it('provides restrained right-click menu actions gated by canSettle', async () => {
    const view = renderCard({
      rowKey: 's-menu',
      visualState: 'done_unread',
      canSettle: true
    })
    const cardEl = view.container.querySelector<HTMLElement>('[data-session-card="s-menu"]')!

    fireEvent.contextMenu(cardEl)
    const tuckItem = await screen.findByRole('menuitem', { name: 'Tuck to tray' })
    expect(screen.getByRole('menuitem', { name: 'Mark as settled' })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: 'Open full conversation' })).toBeTruthy()

    fireEvent.click(tuckItem)
    expect(view.onTuckToTray).toHaveBeenCalledWith('s-menu')

    cleanup()

    const lockedView = renderCard({
      rowKey: 's-locked',
      visualState: 'working',
      canSettle: false
    })
    fireEvent.contextMenu(
      lockedView.container.querySelector<HTMLElement>('[data-session-card="s-locked"]')!
    )
    expect(await screen.findByRole('menuitem', { name: 'Tuck to tray' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Mark as settled' })).toBeNull()
    expect(screen.getByRole('menuitem', { name: 'Open full conversation' })).toBeTruthy()
  })

  it('honors reserved customSize slot dimensions when supplied', () => {
    const view = renderCard({
      rowKey: 's-sized',
      customSize: { width: 340, height: 220 }
    })
    const cardEl = view.container.querySelector<HTMLElement>('[data-session-card="s-sized"]')!
    expect(cardEl.style.width).toBe('340px')
    expect(cardEl.style.minHeight).toBe('220px')
  })

  it('isolates Enter/Space/Shift+Enter on nested settle button from card shortcuts (B10)', () => {
    const view = renderCard({
      rowKey: 's-kbd',
      visualState: 'done_unread',
      canSettle: true
    })
    const cardEl = view.container.querySelector<HTMLElement>('[data-session-card="s-kbd"]')!
    const settleBtn = view.container.querySelector<HTMLButtonElement>(
      '[data-card-settle-btn="s-kbd"]'
    )!

    settleBtn.focus()
    const enterAllowed = fireEvent.keyDown(settleBtn, { key: 'Enter' })
    expect(enterAllowed).toBe(true)
    const shiftEnterAllowed = fireEvent.keyDown(settleBtn, { key: 'Enter', shiftKey: true })
    expect(shiftEnterAllowed).toBe(true)
    const spaceAllowed = fireEvent.keyDown(settleBtn, { key: ' ' })
    expect(spaceAllowed).toBe(true)
    expect(view.onOpenQuickPeek).toHaveBeenCalledTimes(0)
    expect(view.onOpenFullConversation).toHaveBeenCalledTimes(0)

    fireEvent.click(settleBtn)
    expect(view.onSettleCard).toHaveBeenCalledWith('s-kbd')

    // Card-owned focus still handles Enter, Space, and Shift+Enter directly.
    cardEl.focus()
    expect(fireEvent.keyDown(cardEl, { key: 'Enter' })).toBe(false)
    expect(view.onOpenQuickPeek).toHaveBeenCalledTimes(1)
    expect(fireEvent.keyDown(cardEl, { key: ' ' })).toBe(false)
    expect(view.onOpenQuickPeek).toHaveBeenCalledTimes(2)
    expect(fireEvent.keyDown(cardEl, { key: 'Enter', shiftKey: true })).toBe(false)
    expect(view.onOpenFullConversation).toHaveBeenCalledTimes(1)
  })

  it('truncates long host aliases inside the flex tag container without occluding Ctx or actions (B15)', () => {
    const longHost = 'workstation-remote-development-shanghai-windows'
    const view = renderCard(
      {
        rowKey: 's-long-host',
        hostLabel: longHost,
        visualState: 'done_unread',
        canSettle: true,
        contextUsagePercent: 85
      },
      { groupingMode: 'project' }
    )
    const cardEl = view.container.querySelector<HTMLElement>('[data-session-card="s-long-host"]')!
    const tags = cardEl.querySelector<HTMLElement>('.orca-gc-card-tags')!
    const hostChip = tags.querySelector<HTMLElement>('.orca-gc-host-chip')!
    const ctxBadge = cardEl.querySelector<HTMLElement>('[data-ctx-badge]')!
    const actions = cardEl.querySelector<HTMLElement>('.orca-gc-card-actions')!

    expect(hostChip.textContent).toBe(longHost)
    expect(hostChip.getAttribute('title')).toBe(longHost)
    expect(tags.contains(ctxBadge)).toBe(false)
    expect(tags.contains(actions)).toBe(false)

    const tagsCss = cssBlock(COMPONENTS_CSS, '.orca-gc-card-tags')
    expect(tagsCss).toContain('min-width: 0')
    expect(tagsCss).toContain('overflow: hidden')

    const hostChipCss = cssBlock(COMPONENTS_CSS, '.orca-gc-host-chip')
    expect(hostChipCss).toContain('min-width: 0')
    expect(hostChipCss).toContain('overflow: hidden')
    expect(hostChipCss).toContain('text-overflow: ellipsis')
    expect(hostChipCss).not.toContain('flex-shrink: 0')

    expect(cssBlock(COMPONENTS_CSS, '.orca-gc-ctx-badge')).toContain('flex-shrink: 0')
    expect(cssBlock(COMPONENTS_CSS, '.orca-gc-card-actions')).toContain('flex-shrink: 0')
  })
})
