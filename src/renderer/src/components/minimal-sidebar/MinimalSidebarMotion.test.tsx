// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import { MinimalSidebarCollapse } from './MinimalSidebarCollapse'
import {
  COPY_CONFIRM_HOLD_MS,
  MinimalSidebarContextMenuRoot,
  MinimalSidebarCopyMenuItem
} from './MinimalSidebarCopyMenuItem'
import { MinimalSidebarHeader } from './MinimalSidebarHeader'
import { MinimalSidebarHoverPeekPresence } from './MinimalSidebarHoverPeekPresence'
import { MinimalSidebarRowItem } from './MinimalSidebarRow'
import {
  MinimalSidebarRowArrivalProvider,
  ROW_PIN_ARRIVAL_MS,
  useMinimalSidebarRowArrivals
} from './MinimalSidebarRowArrivalContext'
import { MinimalSidebarViewStage } from './MinimalSidebarViewStage'
import { MinimalSidebarWalnutDeck } from './MinimalSidebarWalnutDeck'
import {
  createMinimalSidebarHeldCloses,
  type MinimalSidebarCloseResult
} from './minimal-sidebar-close-recovery'
import type {
  MinimalSidebarDevice,
  MinimalSidebarRow,
  MinimalSidebarView
} from './minimal-sidebar-types'

const msCss = readFileSync(resolve(__dirname, 'minimal-sidebar.css'), 'utf8')

let reducedMotion = false

function makeRow(id = 'row-peek-1', overrides: Partial<MinimalSidebarRow> = {}): MinimalSidebarRow {
  return {
    id,
    settlementKey: `session:local\u0000${id}`,
    kind: 'session',
    title: 'Inspect motion pipeline',
    projectKey: 'orca',
    projectName: 'Orca',
    hostId: 'local',
    hostLabel: 'Local',
    botKey: null,
    botName: null,
    summary: 'Verifying smooth hover peek exit',
    status: 'working',
    unread: false,
    lastActivityAt: 1000,
    repoName: 'Orca',
    branch: 'main',
    path: '/work/orca',
    selected: false,
    target: {
      kind: 'session',
      worktreeId: 'folder:orca',
      hostId: 'local',
      tabId: 'tab-1',
      paneKey: 'pane-1',
      sessionId: id,
      isStructuredChat: true
    },
    ...overrides
  }
}

type FakeWalnutAnimation = {
  animationName: string
  playbackRate: number
  currentTime: number | null
  playState: AnimationPlayState
  finished: Promise<FakeWalnutAnimation>
  play: () => void
  resolveFinished: () => void
}

function createFakeWalnutAnimation(
  animationName: string,
  currentTime: number
): FakeWalnutAnimation {
  let resolve!: (value: FakeWalnutAnimation) => void
  const finished = new Promise<FakeWalnutAnimation>((res) => {
    resolve = res
  })
  const anim: FakeWalnutAnimation = {
    animationName,
    playbackRate: 1,
    currentTime,
    playState: 'running',
    finished,
    play() {
      anim.playState = 'running'
    },
    resolveFinished() {
      anim.playState = 'finished'
      resolve(anim)
    }
  }
  return anim
}

function WalnutDeckHarness({ initial = 'status' }: { initial?: MinimalSidebarView }) {
  const [view, setView] = useState<MinimalSidebarView>(initial)
  return (
    <MinimalSidebarWalnutDeck
      view={view}
      sessionDoneUnreadCount={120}
      sessionUrgentCount={120}
      botDoneUnreadCount={120}
      botUrgentCount={120}
      workingCount={120}
      workingBadgeStatus="needs_you"
      onSelectView={setView}
    />
  )
}

function AsyncArrivalHarness({
  baseRow,
  closeImpl,
  openRestoreImpl
}: {
  baseRow: MinimalSidebarRow
  closeImpl: () => Promise<MinimalSidebarCloseResult>
  openRestoreImpl?: (onOpened: () => void, onCancelled: () => void) => void
}) {
  const [heldCloses] = useState(createMinimalSidebarHeldCloses)
  const [isSettled, setIsSettled] = useState(false)
  const [isPinned, setIsPinned] = useState(false)
  const [settleResult, setSettleResult] = useState<string>('idle')
  const { arrivals, markRowArrival, clearArrivals } = useMinimalSidebarRowArrivals()

  const activeRow: MinimalSidebarRow = { ...baseRow, isPinned }
  const settledRow: MinimalSidebarRow = {
    ...baseRow,
    id: `closed:${baseRow.id}`,
    settledState: 'settled',
    settledAt: 2000
  }

  const triggerSettle = async (): Promise<void> => {
    const ok = await heldCloses.settle(
      activeRow,
      {
        kind: 'close',
        target: {
          hostId: 'local',
          workspaceId: 'folder:orca',
          sessionId: baseRow.id,
          tabId: 'tab-1'
        }
      },
      closeImpl,
      () => {
        markRowArrival(activeRow, 'settle')
        setIsSettled(true)
      }
    )
    setSettleResult(ok ? 'settled' : 'aborted')
  }

  const triggerRestore = (): void => {
    const commitRestore = (): void => {
      markRowArrival(settledRow, 'restore')
      setIsSettled(false)
    }
    if (openRestoreImpl) {
      openRestoreImpl(commitRestore, () => setSettleResult('restore-cancelled'))
    } else {
      commitRestore()
    }
  }

  const triggerPin = (): void => {
    setIsPinned(true)
    markRowArrival(activeRow, 'pin')
  }

  return (
    <MinimalSidebarRowArrivalProvider value={arrivals}>
      <span data-testid="settle-result">{settleResult}</span>
      <button type="button" onClick={() => void triggerSettle()}>
        Settle Async
      </button>
      <button type="button" onClick={triggerRestore}>
        Restore Async
      </button>
      <button type="button" onClick={triggerPin}>
        Pin Row
      </button>
      <button type="button" onClick={clearArrivals}>
        Start Drag
      </button>
      {isSettled ? (
        <div data-testid="settled-list">
          <MinimalSidebarRowItem
            row={settledRow}
            action="restore"
            query=""
            now={2000}
            onSelect={() => {}}
            onHoverStart={() => {}}
            onHoverEnd={() => {}}
          />
        </div>
      ) : (
        <div data-testid="active-list">
          <MinimalSidebarRowItem
            row={activeRow}
            action="settle"
            query=""
            now={2000}
            onSelect={() => {}}
            onHoverStart={() => {}}
            onHoverEnd={() => {}}
          />
        </div>
      )}
    </MinimalSidebarRowArrivalProvider>
  )
}

function makeDevice(urgentCount: number): MinimalSidebarDevice {
  return {
    id: 'local',
    kind: 'local',
    label: 'Local',
    defaultLabel: 'Local',
    fullName: 'Local Machine',
    hasAlias: false,
    online: true,
    counts: {
      needsYou: urgentCount,
      failed: 0,
      working: 0,
      doneUnread: 0,
      urgent: urgentCount
    },
    dotTone: urgentCount > 0 ? 'yellow' : 'online',
    urgentCount,
    countTone: urgentCount > 0 ? 'yellow' : null
  }
}

const NOOP_DEVICE_MENU = {
  hiddenDeviceCount: 0,
  onRenameDevice: () => {},
  onResetDeviceAlias: () => {},
  onToggleDeviceConnection: () => {},
  onHideDevice: () => {},
  onRemoveDevice: () => {},
  onOpenHiddenDevices: () => {},
  onOpenRemoteSettings: () => {}
}

beforeEach(() => {
  reducedMotion = false
  const nativeMatchMedia = window.matchMedia.bind(window)
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
    const result = nativeMatchMedia(query)
    if (query === '(prefers-reduced-motion: reduce)') {
      Object.defineProperty(result, 'matches', { get: () => reducedMotion })
    }
    return result
  })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('MinimalSidebar Wave 2A R2 motion state machines and async arrival lifecycle', () => {
  it('walnut_reverse_animationend_does_not_commit_to_and_async_settle_arrival_only_after_resolve', async () => {
    vi.useFakeTimers()
    let nowMs = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => nowMs)

    // 1. B2: Real Chrome WAAPI reverse-to-0 race (finished + draw-right animationend at ct=0, rate=-3)
    const { container, unmount } = render(<WalnutDeckHarness initial="status" />)
    const deck = container.querySelector<HTMLElement>('.orca-ms-walnut-deck')!
    const paintedTiles = Array.from(deck.querySelectorAll<HTMLElement>('.orca-ms-walnut-tile'))
    const hitTabs = screen.getAllByRole('tab')

    let activeAnims: FakeWalnutAnimation[] = []
    Object.defineProperty(deck, 'getAnimations', {
      configurable: true,
      value: () => activeAnims
    })
    for (const tile of paintedTiles) {
      Object.defineProperty(tile, 'getAnimations', {
        configurable: true,
        value: () => activeAnims
      })
    }

    // Start 0 -> 2, advance to 200ms (< 500ms reverse cutoff), then interrupt to 1 (Bots).
    const draw02 = createFakeWalnutAnimation('orca-ms-walnut-draw-right', 0)
    const sink02 = createFakeWalnutAnimation('orca-ms-walnut-sink-left', 0)
    activeAnims = [draw02, sink02]
    fireEvent.click(hitTabs[2]!)
    expect(deck.getAttribute('data-walnut-state')).toBe('02')

    nowMs += 200
    draw02.currentTime = 200
    sink02.currentTime = 200
    fireEvent.click(hitTabs[1]!)
    expect(deck.getAttribute('data-walnut-state')).toBe('02')
    expect(draw02.playbackRate).toBe(-3)
    expect(sink02.playbackRate).toBe(-3)

    // Chrome finishes reverse at currentTime=0: BOTH finished resolves AND draw-right animationend fires.
    draw02.currentTime = 0
    sink02.currentTime = 0
    await act(async () => {
      draw02.resolveFinished()
      sink02.resolveFinished()
      await Promise.resolve()
      const reverseEnd = new Event('animationend', { bubbles: true })
      Object.defineProperty(reverseEnd, 'animationName', { value: 'orca-ms-walnut-draw-right' })
      paintedTiles[2]!.dispatchEvent(reverseEnd)
    })
    // Must land back at init-0 cooldown — NEVER steady-02 / 21.
    expect(deck.getAttribute('data-walnut-state')).toBe('init-0')
    expect(deck.getAttribute('data-walnut-phase')).toBe('cooldown')

    // Next rAF launches 01 cleanly from slot 0.
    const draw01 = createFakeWalnutAnimation('orca-ms-walnut-draw-mid', 1020)
    activeAnims = [draw01]
    act(() => {
      vi.advanceTimersByTime(32)
    })
    expect(deck.getAttribute('data-walnut-state')).toBe('01')
    expect(deck.getAttribute('data-walnut-phase')).toBe('animating')

    // Forward animationend at currentTime=1020 settles 01 -> steady-01.
    const forwardEnd = new Event('animationend', { bubbles: true })
    Object.defineProperty(forwardEnd, 'animationName', { value: 'orca-ms-walnut-draw-mid' })
    act(() => {
      paintedTiles[1]!.dispatchEvent(forwardEnd)
    })
    expect(deck.getAttribute('data-walnut-state')).toBe('steady-01')
    expect(deck.getAttribute('data-walnut-phase')).toBe('steady')

    // Reverse ordering: animationend fires BEFORE finished resolves during 1 -> 2 -> 1 (at 200ms).
    const draw12 = createFakeWalnutAnimation('orca-ms-walnut-draw-right', 0)
    activeAnims = [draw12]
    fireEvent.click(hitTabs[2]!)
    expect(deck.getAttribute('data-walnut-state')).toBe('12')
    nowMs += 200
    draw12.currentTime = 200
    fireEvent.click(hitTabs[1]!)
    expect(draw12.playbackRate).toBe(-3)

    draw12.currentTime = 0
    const earlyReverseEnd = new Event('animationend', { bubbles: true })
    Object.defineProperty(earlyReverseEnd, 'animationName', { value: 'orca-ms-walnut-draw-right' })
    act(() => {
      paintedTiles[2]!.dispatchEvent(earlyReverseEnd)
    })
    // Ignored: still draining 12, NOT steady-12.
    expect(deck.getAttribute('data-walnut-state')).toBe('12')
    await act(async () => {
      draw12.resolveFinished()
      await Promise.resolve()
    })
    expect(deck.getAttribute('data-walnut-state')).toBe('steady-01')
    expect(deck.getAttribute('data-walnut-phase')).toBe('cooldown')
    act(() => {
      vi.advanceTimersByTime(32)
    })
    expect(deck.getAttribute('data-walnut-state')).toBe('steady-01')
    expect(deck.getAttribute('data-walnut-phase')).toBe('steady')

    // Post-cutoff (> 500ms) forward drain: 1 -> 2 at 600ms -> click 0 accelerates +3x to steady-12 -> 20.
    const draw12Fwd = createFakeWalnutAnimation('orca-ms-walnut-draw-right', 0)
    activeAnims = [draw12Fwd]
    fireEvent.click(hitTabs[2]!)
    nowMs += 600
    draw12Fwd.currentTime = 600
    fireEvent.click(hitTabs[0]!)
    expect(draw12Fwd.playbackRate).toBe(3)
    draw12Fwd.currentTime = 1020
    await act(async () => {
      draw12Fwd.resolveFinished()
      await Promise.resolve()
    })
    expect(deck.getAttribute('data-walnut-state')).toBe('steady-12')
    expect(deck.getAttribute('data-walnut-phase')).toBe('cooldown')
    act(() => {
      vi.advanceTimersByTime(32)
    })
    expect(deck.getAttribute('data-walnut-state')).toBe('20')
    unmount()

    // 2. B6: Async settle (> 480ms) emits arrival ONLY when close confirms and target settled row mounts.
    let resolveClose!: (result: MinimalSidebarCloseResult) => void
    let triggerRestoreSuccess!: () => void
    const row = makeRow('sess-async-1')
    const arrivalView = render(
      <AsyncArrivalHarness
        baseRow={row}
        closeImpl={() =>
          new Promise<MinimalSidebarCloseResult>((resolve) => {
            resolveClose = resolve
          })
        }
        openRestoreImpl={(onOpened) => {
          triggerRestoreSuccess = onOpened
        }}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Settle Async' }))
    // Even after 900ms (> 480ms old TTL), while awaiting confirm/host retirement, source row must NOT bounce.
    act(() => {
      vi.advanceTimersByTime(900)
    })
    expect(
      arrivalView.container
        .querySelector('[data-testid="active-list"] .orca-ms-row')
        ?.getAttribute('data-row-arrival')
    ).toBeNull()

    await act(async () => {
      resolveClose('closed')
      await Promise.resolve()
    })
    expect(screen.getByTestId('settle-result').textContent).toBe('settled')
    const settledRowEl = arrivalView.container.querySelector<HTMLElement>(
      '[data-testid="settled-list"] .orca-ms-row'
    )!
    expect(settledRowEl.getAttribute('data-row-arrival')).toBe('settle')
    act(() => {
      vi.advanceTimersByTime(479)
    })
    expect(settledRowEl.getAttribute('data-row-arrival')).toBe('settle')
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(settledRowEl.getAttribute('data-row-arrival')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)

    // Async restore (> 480ms): stays quiet while reopening, then target active row consumes restore arrival.
    fireEvent.click(screen.getByRole('button', { name: 'Restore Async' }))
    act(() => {
      vi.advanceTimersByTime(900)
    })
    expect(settledRowEl.getAttribute('data-row-arrival')).toBeNull()

    act(() => {
      triggerRestoreSuccess()
    })
    const restoredRowEl = arrivalView.container.querySelector<HTMLElement>(
      '[data-testid="active-list"] .orca-ms-row'
    )!
    expect(restoredRowEl.getAttribute('data-row-arrival')).toBe('restore')
    act(() => {
      vi.advanceTimersByTime(480)
    })
    expect(restoredRowEl.getAttribute('data-row-arrival')).toBeNull()

    // Non-drag pin arrival plays on pinned row and clears at 320ms.
    fireEvent.click(screen.getByRole('button', { name: 'Pin Row' }))
    expect(restoredRowEl.getAttribute('data-row-arrival')).toBe('pin')
    act(() => {
      vi.advanceTimersByTime(ROW_PIN_ARRIVAL_MS)
    })
    expect(restoredRowEl.getAttribute('data-row-arrival')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    arrivalView.unmount()
  })

  it('async_settle_cancel_emits_zero_arrival_and_delay_stage_is_inert', async () => {
    vi.useFakeTimers()

    // 1. B6 counterexamples: cancelled, unconfirmed, or rejected async settle & failed restore emit ZERO arrival.
    for (const outcome of ['not_started', 'unconfirmed', 'reject'] as const) {
      let finishClose!: () => void
      const view = render(
        <AsyncArrivalHarness
          baseRow={makeRow(`sess-cancel-${outcome}`)}
          closeImpl={() =>
            new Promise<MinimalSidebarCloseResult>((resolve, reject) => {
              finishClose = () => {
                if (outcome === 'reject') {
                  reject(new Error('host offline'))
                } else {
                  resolve(outcome)
                }
              }
            })
          }
        />
      )
      const activeRowEl = view.container.querySelector<HTMLElement>(
        '[data-testid="active-list"] .orca-ms-row'
      )!
      fireEvent.click(screen.getByRole('button', { name: 'Settle Async' }))
      await act(async () => {
        finishClose()
        await Promise.resolve()
      })
      expect(screen.getByTestId('settle-result').textContent).toBe('aborted')
      expect(activeRowEl.getAttribute('data-row-arrival')).toBeNull()
      expect(vi.getTimerCount()).toBe(0)
      view.unmount()
    }

    // Cancelled async restore emits zero arrival; drag start clears any active arrival in 0ms.
    let cancelRestore!: () => void
    const dragView = render(
      <AsyncArrivalHarness
        baseRow={makeRow('sess-drag-clear')}
        closeImpl={async () => 'closed'}
        openRestoreImpl={(_onOpened, onCancelled) => {
          cancelRestore = onCancelled
        }}
      />
    )
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Settle Async' }))
      await Promise.resolve()
    })
    const settledEl = dragView.container.querySelector<HTMLElement>(
      '[data-testid="settled-list"] .orca-ms-row'
    )!
    expect(settledEl.getAttribute('data-row-arrival')).toBe('settle')
    fireEvent.click(screen.getByRole('button', { name: 'Start Drag' }))
    expect(settledEl.getAttribute('data-row-arrival')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)

    fireEvent.click(screen.getByRole('button', { name: 'Restore Async' }))
    act(() => {
      cancelRestore()
    })
    expect(settledEl.getAttribute('data-row-arrival')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    dragView.unmount()

    // 2. B5: ViewStage delay stage is genuinely inert; cascade rows 1..5/rest stay inert until animationstart.
    const rows = Array.from({ length: 8 }, (_, idx) => (
      <div key={idx} className="orca-ms-row" data-test-idx={idx}>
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
        <div>{rows}</div>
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
        <div>{rows}</div>
      </MinimalSidebarViewStage>
    )
    const stageEl = stageView.container.querySelector<HTMLElement>('.orca-ms-view-stage')!
    expect(stageEl.getAttribute('data-view-motion')).toBe('delay')
    expect(stageEl.inert).toBe(true)

    // PointerDown on outer list-host cancels delay immediately and removes inert.
    fireEvent.pointerDown(stageView.container.querySelector('.orca-ms-list-host')!)
    expect(stageEl.getAttribute('data-view-motion')).toBe('steady')
    expect(stageEl.inert).toBe(false)

    // Enter cascade after 690ms: row 0 interactive immediately, rows 1..rest waiting + inert until animationstart.
    stageView.rerender(
      <MinimalSidebarViewStage
        activeView="working"
        isScrolled={false}
        isDragging={false}
        query=""
        onQueryChange={() => {}}
        onScrollToTop={() => {}}
      >
        <div>{rows}</div>
      </MinimalSidebarViewStage>
    )
    const workingStage = stageView.container.querySelector<HTMLElement>('.orca-ms-view-stage')!
    expect(workingStage.inert).toBe(true)
    act(() => {
      vi.advanceTimersByTime(690)
    })
    expect(workingStage.getAttribute('data-view-motion')).toBe('cascade')
    expect(workingStage.inert).toBe(false)
    const stageRows = Array.from(workingStage.querySelectorAll<HTMLElement>('.orca-ms-row'))
    expect(stageRows.map((el) => el.getAttribute('data-ms-stagger'))).toEqual([
      '0',
      '1',
      '2',
      '3',
      '4',
      '5',
      'rest',
      'rest'
    ])
    expect(stageRows[0]!.getAttribute('data-ms-stagger-waiting')).toBeNull()
    expect(stageRows[0]!.inert).toBe(false)
    for (const waitingRow of stageRows.slice(1)) {
      expect(waitingRow.getAttribute('data-ms-stagger-waiting')).toBe('true')
      expect(waitingRow.inert).toBe(true)
    }

    // Firing animationstart on row 5 unlocks row 5 on its first visible frame while row 4 stays waiting.
    const row5Start = new Event('animationstart', { bubbles: true })
    Object.defineProperty(row5Start, 'animationName', { value: 'orca-ms-walnut-list-fall' })
    act(() => {
      stageRows[5]!.dispatchEvent(row5Start)
    })
    expect(stageRows[5]!.getAttribute('data-ms-stagger-waiting')).toBeNull()
    expect(stageRows[5]!.inert).toBe(false)
    expect(stageRows[4]!.getAttribute('data-ms-stagger-waiting')).toBe('true')
    expect(stageRows[4]!.inert).toBe(true)

    // PointerDown during cascade cancels immediately and strips all stagger/waiting/inert.
    fireEvent.pointerDown(stageView.container.querySelector('.orca-ms-list-host')!)
    expect(workingStage.getAttribute('data-view-motion')).toBe('steady')
    expect(workingStage.querySelector('[data-ms-stagger]')).toBeNull()
    expect(workingStage.querySelector('[data-ms-stagger-waiting]')).toBeNull()
    for (const r of stageRows) {
      expect(r.inert).toBe(false)
    }
    stageView.unmount()
  })

  it('minimal_sidebar_static_collapse_constrains_inline_column_and_min_width_zero', () => {
    expect(msCss.match(/(?:^|\n)\.orca-ms-collapse-static\s*\{([^{}]*)\}/)?.[1]).toContain(
      'grid-template-columns: minmax(0, 1fr);'
    )
    expect(msCss.match(/(?:^|\n)\.orca-ms-collapse-static-inner\s*\{([^{}]*)\}/)?.[1]).toContain(
      'min-width: 0;'
    )
  })

  it('item104_alignment_drag_b3_b4_b7_preserved', () => {
    vi.useFakeTimers()

    // 1. B1 hit layer & reduced-motion F4 no-replay preserved.
    reducedMotion = true
    const deckView = render(<WalnutDeckHarness initial="status" />)
    const deck = deckView.container.querySelector<HTMLElement>('.orca-ms-walnut-deck')!
    const tabs = screen.getAllByRole('tab')
    for (const tile of deck.querySelectorAll<HTMLElement>('.orca-ms-walnut-tile')) {
      expect(tile.getAttribute('aria-hidden')).toBe('true')
    }
    for (const tab of tabs) {
      expect(tab.closest('.orca-ms-walnut-hits')).toBeTruthy()
    }
    fireEvent.click(tabs[2]!)
    fireEvent.click(tabs[1]!)
    expect(deck.getAttribute('data-walnut-state')).toBe('steady-21')
    expect(vi.getTimerCount()).toBe(0)
    reducedMotion = false
    deckView.rerender(<WalnutDeckHarness initial="status" />)
    expect(deck.getAttribute('data-walnut-state')).toBe('steady-21')
    expect(deck.getAttribute('data-walnut-phase')).toBe('steady')
    deckView.unmount()

    // 2. B3 default-open static collapse -> first collapse inert -> re-expand via ForkCollapse.
    const collapseView = render(
      <MinimalSidebarCollapse open>
        <div>Expanded project rows</div>
      </MinimalSidebarCollapse>
    )
    expect(collapseView.container.querySelector('.orca-ms-collapse-static')).toBeTruthy()
    expect(collapseView.container.querySelector('.orca-fm-collapse')).toBeNull()
    collapseView.rerender(
      <MinimalSidebarCollapse open={false}>
        <div>Expanded project rows</div>
      </MinimalSidebarCollapse>
    )
    const closingEl = collapseView.container.querySelector<HTMLElement>('.orca-ms-collapse-static')!
    expect(closingEl.inert).toBe(true)
    act(() => {
      vi.advanceTimersByTime(280)
    })
    expect(collapseView.container.querySelector('.orca-ms-collapse-static')).toBeNull()
    collapseView.rerender(
      <MinimalSidebarCollapse open>
        <div>Expanded project rows</div>
      </MinimalSidebarCollapse>
    )
    expect(collapseView.container.querySelector('.orca-fm-collapse')).toBeTruthy()
    collapseView.unmount()

    // 3. B6 #1 device pill width-slot & B1 Add button placement in device-row.
    const inputRef = { current: null }
    const headerProps = {
      view: 'status' as const,
      sessionDoneUnreadCount: 0,
      sessionUrgentCount: 0,
      botDoneUnreadCount: 0,
      botUrgentCount: 0,
      activeDevice: 'all' as const,
      query: '',
      searchInputRef: inputRef,
      onSelectView: () => {},
      onSelectDevice: () => {},
      onQueryChange: () => {},
      onOpenPalette: () => {},
      onOpenAddProject: () => {},
      onOpenNewWorkspace: () => {},
      onOpenNewBot: () => {},
      deviceMenuHandlers: NOOP_DEVICE_MENU
    }
    const headerView = render(<MinimalSidebarHeader {...headerProps} devices={[makeDevice(0)]} />)
    const countSlot = headerView.container.querySelector<HTMLElement>('.orca-ms-dev-cnt-slot')!
    expect(countSlot.getAttribute('data-dev-count-open')).toBe('false')
    expect(
      headerView.container
        .querySelector('[data-minimal-create-btn]')
        ?.closest('.orca-ms-device-row')
    ).toBeTruthy()
    headerView.rerender(<MinimalSidebarHeader {...headerProps} devices={[makeDevice(4)]} />)
    expect(countSlot.getAttribute('data-dev-count-open')).toBe('true')
    headerView.unmount()

    // 4. B7 copy confirm 360ms hold + Escape cancel + reduced-motion immediate close.
    const onCopy = vi.fn()
    const copyView = render(
      <MinimalSidebarContextMenuRoot>
        <ContextMenuTrigger asChild>
          <button type="button">Row Trigger</button>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <MinimalSidebarCopyMenuItem label="Copy session ID" onCopy={onCopy} />
        </ContextMenuContent>
      </MinimalSidebarContextMenuRoot>
    )
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Row Trigger' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy session ID' }))
    expect(onCopy).toHaveBeenCalledTimes(1)
    expect(
      screen
        .getByRole('menuitem', { name: 'Copy session ID' })
        .querySelector('[data-fm-copied="true"]')
    ).toBeTruthy()
    act(() => {
      vi.advanceTimersByTime(COPY_CONFIRM_HOLD_MS - 1)
    })
    expect(screen.getByRole('menuitem', { name: 'Copy session ID' })).toBeTruthy()
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(screen.queryByRole('menuitem', { name: 'Copy session ID' })).toBeNull()

    fireEvent.contextMenu(screen.getByRole('button', { name: 'Row Trigger' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy session ID' }))
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('menuitem', { name: 'Copy session ID' })).toBeNull()

    reducedMotion = true
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Row Trigger' }))
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy session ID' }))
    expect(screen.queryByRole('menuitem', { name: 'Copy session ID' })).toBeNull()
    expect(
      setTimeoutSpy.mock.calls.filter(([, delay]) => delay === COPY_CONFIRM_HOLD_MS)
    ).toHaveLength(0)
    copyView.unmount()
    vi.clearAllTimers()

    // 5. HoverPeek soft-exit inert & immediateDismiss preserved.
    reducedMotion = false
    const peek = { row: makeRow('row-peek-2'), top: 24, left: 260 }
    const peekView = render(<MinimalSidebarHoverPeekPresence peek={peek} />)
    peekView.rerender(<MinimalSidebarHoverPeekPresence peek={null} immediateDismiss={false} />)
    expect(document.querySelector<HTMLElement>('.orca-ms-peek')!.inert).toBe(true)
    act(() => {
      vi.advanceTimersByTime(280)
    })
    expect(document.querySelector('.orca-ms-peek')).toBeNull()
    peekView.rerender(<MinimalSidebarHoverPeekPresence peek={peek} immediateDismiss={false} />)
    peekView.rerender(<MinimalSidebarHoverPeekPresence peek={null} immediateDismiss />)
    expect(document.querySelector('.orca-ms-peek')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    peekView.unmount()
  })
})
