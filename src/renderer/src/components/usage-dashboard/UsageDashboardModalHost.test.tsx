// @vitest-environment happy-dom
import fs from 'node:fs'
import path from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FORK_DURATION_EXIT_MS } from '@/components/fork-motion'
import { TooltipProvider } from '@/components/ui/tooltip'
import { MinimalSidebarFooter } from '@/components/minimal-sidebar/MinimalSidebarFooter'
import type { UsageDashboardClientDeps } from './usage-dashboard-client'
import type {
  UsageDashboardQueryRequest,
  UsageDashboardQueryResponse
} from './usage-dashboard-contract'
import {
  peekUsageDashboardReturnFocus,
  USAGE_DASHBOARD_SCOPE_STORAGE_KEY,
  useUsageDashboardStore
} from './usage-dashboard-store'
import { UsageDashboardDetailsTable } from './UsageDashboardDetailsTable'
import UsageDashboardModal from './UsageDashboardModal'
import { UsageDashboardModalHost } from './UsageDashboardModalHost'
import { UsageDashboardNoticeList } from './UsageDashboardNoticeList'

function makeSampleResponse(request: UsageDashboardQueryRequest): UsageDashboardQueryResponse {
  const mult = request.scope === 'all' ? 2 : 1
  return {
    schemaVersion: 1,
    generatedAtMs: 1_765_785_600_000,
    range: request.range,
    scope: request.scope,
    granularity: request.range === '24h' ? 'hour' : 'day',
    totalSessionCount: 39 * mult,
    totals: {
      uncachedInputTokens: 17_450_000 * mult,
      cacheReadTokens: 374_790_000 * mult,
      cacheWriteTokens: 0,
      outputTokens: 2_800_000 * mult,
      reasoningTokens: 0,
      totalProcessedTokens: 395_040_000 * mult,
      costUsd: 138.4 * mult,
      cacheSavingsUsd: 843.28 * mult,
      hasUnpricedModels: false
    },
    providers: [
      {
        provider: 'antigravity',
        sessionCount: 39 * mult,
        uncachedInputTokens: 17_450_000 * mult,
        cacheReadTokens: 374_790_000 * mult,
        cacheWriteTokens: 0,
        outputTokens: 2_800_000 * mult,
        reasoningTokens: 0,
        totalProcessedTokens: 395_040_000 * mult,
        costUsd: 138.4 * mult,
        cacheSavingsUsd: 843.28 * mult,
        hasUnpricedModels: false
      }
    ],
    series: [
      {
        bucketKey: '2026-12-15T15',
        bucketStartMs: 1_765_782_000_000,
        byProvider: {
          antigravity: {
            tokens: 395_040_000 * mult,
            costUsd: 138.4 * mult,
            cacheSavingsUsd: 843.28 * mult
          }
        },
        totalTokens: 395_040_000 * mult,
        totalCostUsd: 138.4 * mult
      }
    ],
    models: [
      {
        provider: 'antigravity',
        model: 'gemini-4-neon',
        rawModels: ['gemini-4-neon-high', 'gemini-4-neon-xhigh'],
        sessionCount: 39 * mult,
        uncachedInputTokens: 17_450_000 * mult,
        cacheReadTokens: 374_790_000 * mult,
        cacheWriteTokens: 0,
        outputTokens: 2_800_000 * mult,
        reasoningTokens: 0,
        totalProcessedTokens: 395_040_000 * mult,
        costUsd: 138.4 * mult,
        cacheSavingsUsd: 843.28 * mult,
        unpriced: false
      }
    ],
    diagnostics: {
      zstFilesScanned: 0,
      zstFilesSkipped: 0,
      corruptFilesSkipped: 0,
      scanDurationMs: 12
    }
  }
}

describe('UsageDashboardModalHost', () => {
  const originalUserAgent = navigator.userAgent

  beforeEach(() => {
    window.localStorage.clear()
    useUsageDashboardStore.getState().resetForTests()
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      configurable: true
    })
  })

  afterEach(() => {
    cleanup()
    Object.defineProperty(navigator, 'userAgent', {
      value: originalUserAgent,
      configurable: true
    })
  })

  it('guards shortcut against ime and editable inputs', () => {
    render(
      <TooltipProvider>
        <div>
          <textarea data-testid="editor-textarea" />
          <input data-testid="editor-input" type="text" />
          <div data-testid="non-editable" tabIndex={0} />
          <UsageDashboardModalHost />
        </div>
      </TooltipProvider>
    )

    const textarea = screen.getByTestId('editor-textarea')
    textarea.focus()
    fireEvent.keyDown(textarea, { key: 'U', code: 'KeyU', ctrlKey: true, shiftKey: true })
    expect(useUsageDashboardStore.getState().open).toBe(false)

    const input = screen.getByTestId('editor-input')
    input.focus()
    fireEvent.keyDown(input, { key: 'U', code: 'KeyU', ctrlKey: true, shiftKey: true })
    expect(useUsageDashboardStore.getState().open).toBe(false)

    const nonEditable = screen.getByTestId('non-editable')
    nonEditable.focus()

    // IME composing must never hijack composition or open the dashboard.
    const imeEvent = new KeyboardEvent('keydown', {
      key: 'U',
      code: 'KeyU',
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true
    })
    Object.defineProperty(imeEvent, 'isComposing', { value: true })
    act(() => {
      nonEditable.dispatchEvent(imeEvent)
    })
    expect(useUsageDashboardStore.getState().open).toBe(false)

    // Non-editable surface with Ctrl+Shift+U on Windows/Linux toggles open and closed.
    fireEvent.keyDown(nonEditable, { key: 'U', code: 'KeyU', ctrlKey: true, shiftKey: true })
    expect(useUsageDashboardStore.getState().open).toBe(true)

    fireEvent.keyDown(nonEditable, { key: 'U', code: 'KeyU', ctrlKey: true, shiftKey: true })
    expect(useUsageDashboardStore.getState().open).toBe(false)

    // macOS Cmd+Shift+U toggles open and closed cleanly.
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      configurable: true
    })
    fireEvent.keyDown(nonEditable, { key: 'U', code: 'KeyU', metaKey: true, shiftKey: true })
    expect(useUsageDashboardStore.getState().open).toBe(true)

    fireEvent.keyDown(nonEditable, { key: 'U', code: 'KeyU', metaKey: true, shiftKey: true })
    expect(useUsageDashboardStore.getState().open).toBe(false)
  })

  it('re-queries with scope=all and persists when toggling scope inside modal', async () => {
    const queriedScopes: UsageDashboardQueryRequest['scope'][] = []
    const deps: UsageDashboardClientDeps = {
      queryLocalDashboard: vi.fn(async (req) => {
        queriedScopes.push(req.scope)
        return makeSampleResponse(req)
      }),
      queryLocalLegacy: vi.fn(async () => ({})),
      checkRemoteCapabilities: vi.fn(async () => ({
        supportsDashboard: true,
        supportsLegacyAnalytics: true
      })),
      queryRemoteDashboard: vi.fn(async (_id, req) => makeSampleResponse(req)),
      queryRemoteLegacy: vi.fn(async () => ({}))
    }

    useUsageDashboardStore.getState().openDashboard()
    render(
      <TooltipProvider>
        <UsageDashboardModal clientDeps={deps} isWebClientOverride={false} />
      </TooltipProvider>
    )

    await waitFor(() => {
      expect(screen.getByTestId('usage-hero-total').textContent).toBe('395M')
    })
    expect(queriedScopes).toEqual(['orca'])

    fireEvent.click(screen.getByRole('radio', { name: 'All sessions' }))

    await waitFor(() => {
      expect(screen.getByTestId('usage-hero-total').textContent).toBe('790M')
    })
    expect(queriedScopes).toEqual(['orca', 'all'])
    expect(window.localStorage.getItem(USAGE_DASHBOARD_SCOPE_STORAGE_KEY)).toBe('all')
  })

  it('restores focus ignores repeat and preserves compact layout', async () => {
    render(
      <TooltipProvider>
        <div>
          <MinimalSidebarFooter
            counts={{ urgent: 0, needsYou: 52, failed: 12, working: 38, doneUnread: 17 }}
            onExitToClassic={() => undefined}
          />
          <UsageDashboardModalHost />
          <UsageDashboardDetailsTable
            data={makeSampleResponse({ range: '24h', scope: 'orca' })}
            mode="tokens"
            detailTab="model"
            onDetailTabChange={() => undefined}
          />
        </div>
      </TooltipProvider>
    )

    // B15: MinimalSidebarFooter renders a compact icon-only Usage button beside Classic (no text label).
    const usageButton = screen.getByRole('button', { name: 'Open usage dashboard' })
    const classicButton = screen.getByRole('button', { name: 'Classic' })
    expect(usageButton.textContent?.trim()).toBe('')
    expect(classicButton.textContent).toBe('Classic')

    // B15: Details table sits inside its own horizontal scroll wrapper.
    const tableWrap = screen.getByTestId('usage-details-table-wrap')
    expect(tableWrap.className).toContain('orca-ud-table-wrap')
    expect(tableWrap.querySelector('table.orca-ud-table')).not.toBeNull()

    // B12: Holding Ctrl+Shift+U with repeat=true does not toggle repeatedly.
    usageButton.focus()
    expect(document.activeElement).toBe(usageButton)
    fireEvent.keyDown(usageButton, {
      key: 'U',
      code: 'KeyU',
      ctrlKey: true,
      shiftKey: true,
      repeat: true
    })
    expect(useUsageDashboardStore.getState().open).toBe(false)

    // Opening from button captures opener, and closing restores focus to the button even after Host unmount.
    fireEvent.click(usageButton)
    expect(useUsageDashboardStore.getState().open).toBe(true)

    // Simulate focus having moved inside dialog / body before close.
    usageButton.blur()
    expect(document.activeElement).not.toBe(usageButton)

    act(() => {
      useUsageDashboardStore.getState().closeDashboard()
    })
    await waitFor(() => {
      expect(document.activeElement).toBe(usageButton)
    })
  })

  it('keeps dialog host mounted through exit transition and shortcuts under reduced motion', async () => {
    let reducedMotion = false
    const nativeMatchMedia = window.matchMedia.bind(window)
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
      const result = nativeMatchMedia(query)
      if (query === '(prefers-reduced-motion: reduce)') {
        Object.defineProperty(result, 'matches', { get: () => reducedMotion })
      }
      return result
    })

    const view = render(
      <TooltipProvider>
        <div>
          <button type="button" data-testid="usage-opener">
            Open usage
          </button>
          <UsageDashboardModalHost />
        </div>
      </TooltipProvider>
    )

    const opener = screen.getByTestId('usage-opener')
    expect(screen.queryByTestId('usage-dashboard-modal-host')).toBeNull()

    opener.focus()
    act(() => useUsageDashboardStore.getState().openDashboard())
    await screen.findByRole('dialog')

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      opener.blur()
      act(() => useUsageDashboardStore.getState().closeDashboard())
      expect(screen.getByTestId('usage-dashboard-modal-host').getAttribute('data-fm-state')).toBe(
        'exiting'
      )
      expect(document.activeElement).not.toBe(opener)

      act(() => {
        vi.advanceTimersByTime(FORK_DURATION_EXIT_MS - 1)
      })
      expect(screen.getByTestId('usage-dashboard-modal-host')).toBeTruthy()
      expect(document.activeElement).not.toBe(opener)

      act(() => {
        vi.advanceTimersByTime(1)
      })
      expect(screen.queryByTestId('usage-dashboard-modal-host')).toBeNull()
      expect(document.activeElement).toBe(opener)
      view.unmount()

      // Reduced motion unmounts synchronously at 0ms and still restores focus.
      reducedMotion = true
      render(
        <TooltipProvider>
          <div>
            <button type="button" data-testid="usage-opener-reduced">
              Open usage reduced
            </button>
            <UsageDashboardModalHost />
          </div>
        </TooltipProvider>
      )
      const reducedOpener = screen.getByTestId('usage-opener-reduced')
      reducedOpener.focus()
      act(() => useUsageDashboardStore.getState().openDashboard())
      expect(screen.getByTestId('usage-dashboard-modal-host')).toBeTruthy()

      reducedOpener.blur()
      act(() => useUsageDashboardStore.getState().closeDashboard())
      expect(screen.queryByTestId('usage-dashboard-modal-host')).toBeNull()
      expect(document.activeElement).toBe(reducedOpener)
    } finally {
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  })

  it('exiting_overlay_inert_and_rapid_reopen_focus_and_notice_freeze', async () => {
    let reducedMotion = false
    const nativeMatchMedia = window.matchMedia.bind(window)
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
      const result = nativeMatchMedia(query)
      if (query === '(prefers-reduced-motion: reduce)') {
        Object.defineProperty(result, 'matches', { get: () => reducedMotion })
      }
      return result
    })
    const nativeGetComputedStyle = window.getComputedStyle.bind(window)
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const styles = nativeGetComputedStyle(el, pseudo)
      const slot = el.getAttribute?.('data-slot')
      if (slot !== 'dialog-content' && slot !== 'dialog-overlay') {
        return styles
      }
      return new Proxy(styles, {
        get(target, prop) {
          if (prop === 'animationName') {
            return el.getAttribute('data-state') === 'closed'
              ? 'orca-fm-fade-out'
              : 'orca-fm-modal-enter'
          }
          const value = Reflect.get(target, prop, target)
          return typeof value === 'function' ? value.bind(target) : value
        }
      })
    })

    const hostView = render(
      <TooltipProvider>
        <div>
          <button type="button" data-testid="usage-rapid-opener">
            Open usage
          </button>
          <UsageDashboardModalHost />
        </div>
      </TooltipProvider>
    )

    const opener = screen.getByTestId('usage-rapid-opener')
    opener.focus()
    act(() => useUsageDashboardStore.getState().openDashboard())
    const dialog = await screen.findByRole('dialog')

    // B7: Segmented controls render shared layoutId slider and move it on click & keyboard arrows.
    const rangeGroup = screen.getByRole('radiogroup', { name: 'Time range' })
    const r24h = within(rangeGroup).getByRole('radio', { name: '24h' })
    const r7d = within(rangeGroup).getByRole('radio', { name: '7d' })
    expect(r24h.querySelector('[data-slot="fork-motion-slider"]')).not.toBeNull()
    expect(r7d.querySelector('[data-slot="fork-motion-slider"]')).toBeNull()
    r24h.focus()
    fireEvent.keyDown(r24h, { key: 'ArrowRight' })
    expect(r7d.getAttribute('aria-checked')).toBe('true')
    expect(r7d.querySelector('[data-slot="fork-motion-slider"]')).not.toBeNull()
    expect(r24h.querySelector('[data-slot="fork-motion-slider"]')).toBeNull()

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      // Close while Radix Presence holds unmountSuspended (matching real Chromium exit window).
      fireEvent.keyDown(window, { key: 'U', code: 'KeyU', ctrlKey: true, shiftKey: true })
      expect(useUsageDashboardStore.getState().open).toBe(false)

      const exitingContent = document.querySelector<HTMLElement>('[data-ud-modal="true"]')
      const exitingOverlay = document.querySelector<HTMLElement>('[data-slot="dialog-overlay"]')
      expect(exitingContent).toBe(dialog)
      expect(exitingContent?.hasAttribute('inert')).toBe(true)
      expect(exitingContent?.getAttribute('data-ud-modal-state')).toBe('exiting')
      expect(exitingOverlay?.className).toContain('pointer-events-none!')

      // B1: Escape during exit is short-circuited; B2: focus is not returned to opener mid-exit.
      fireEvent.keyDown(document, { key: 'Escape' })
      expect(useUsageDashboardStore.getState().open).toBe(false)
      expect(document.activeElement).not.toBe(opener)

      // B2: Rapid reopen during the 280ms exit reuses FocusScope and actively recaptures modal focus.
      opener.blur()
      act(() => {
        vi.advanceTimersByTime(100)
      })
      fireEvent.keyDown(window, { key: 'U', code: 'KeyU', ctrlKey: true, shiftKey: true })
      expect(useUsageDashboardStore.getState().open).toBe(true)
      expect(document.querySelector('[data-ud-modal="true"]')).toBe(dialog)
      expect(dialog.hasAttribute('inert')).toBe(false)
      expect(exitingOverlay?.className).not.toContain('pointer-events-none!')
      expect(dialog.contains(document.activeElement)).toBe(true)

      // Closing again and letting full 280ms settle restores focus once to original opener.
      fireEvent.keyDown(window, { key: 'U', code: 'KeyU', ctrlKey: true, shiftKey: true })
      expect(document.activeElement).not.toBe(opener)
      act(() => {
        vi.advanceTimersByTime(FORK_DURATION_EXIT_MS - 1)
      })
      expect(document.activeElement).not.toBe(opener)
      act(() => {
        vi.advanceTimersByTime(1)
      })
      expect(screen.queryByTestId('usage-dashboard-modal-host')).toBeNull()
      expect(document.activeElement).toBe(opener)
      hostView.unmount()

      // B6: NoticeList freezes last non-empty notices during 280ms exit, overwrites on new open, 0ms reduced.
      const noticeView = render(
        <UsageDashboardNoticeList
          notices={[
            { kind: 'host-failed', hostId: 'h1', hostLabel: 'Mac Mini', detail: 'timeout' }
          ]}
          pendingHostLabels={['Slow Mac']}
          onRetryHost={() => undefined}
        />
      )
      expect(screen.getByText(/Still loading Slow Mac/)).toBeTruthy()
      expect(screen.getByText(/Mac Mini/)).toBeTruthy()

      noticeView.rerender(
        <UsageDashboardNoticeList
          notices={[]}
          pendingHostLabels={[]}
          onRetryHost={() => undefined}
        />
      )
      const exitingNotice = screen.getByTestId('usage-notice-list-exiting')
      expect(exitingNotice.closest('[data-fm-state]')?.getAttribute('data-fm-state')).toBe(
        'exiting'
      )
      expect(exitingNotice.textContent).toContain('Slow Mac')
      expect(exitingNotice.textContent).toContain('Mac Mini')

      // New notice during exit immediately overwrites frozen payload.
      noticeView.rerender(
        <UsageDashboardNoticeList
          notices={[{ kind: 'host-offline', hostId: 'h2', hostLabel: 'Linux Box' }]}
          pendingHostLabels={[]}
          onRetryHost={() => undefined}
        />
      )
      expect(screen.getByTestId('usage-notice-list').textContent).toContain('Linux Box')
      expect(screen.getByTestId('usage-notice-list').textContent).not.toContain('Slow Mac')

      noticeView.rerender(
        <UsageDashboardNoticeList
          notices={[]}
          pendingHostLabels={[]}
          onRetryHost={() => undefined}
        />
      )
      act(() => {
        vi.advanceTimersByTime(FORK_DURATION_EXIT_MS)
      })
      expect(screen.queryByTestId('usage-notice-list-exiting')).toBeNull()
      noticeView.unmount()

      reducedMotion = true
      const reducedNoticeView = render(
        <UsageDashboardNoticeList
          notices={[{ kind: 'host-offline', hostId: 'h3', hostLabel: 'Reduced Box' }]}
          pendingHostLabels={[]}
          onRetryHost={() => undefined}
        />
      )
      reducedNoticeView.rerender(
        <UsageDashboardNoticeList
          notices={[]}
          pendingHostLabels={[]}
          onRetryHost={() => undefined}
        />
      )
      expect(screen.queryByTestId('usage-notice-list-exiting')).toBeNull()
      reducedNoticeView.unmount()

      // B1 & B4 CSS cascade invariants: exiting overlay uses !important and reduce block sits after all animated rules.
      const css = fs.readFileSync(path.join(__dirname, 'usage-dashboard.css'), 'utf8')
      expect(css).toMatch(
        /\[data-ud-modal-state='exiting'\][\s\S]*pointer-events:\s*none\s*!important;/
      )
      const reduceIdx = css.lastIndexOf('@media (prefers-reduced-motion: reduce)')
      const beforeReduce = css.slice(0, reduceIdx)
      const fromReduce = css.slice(reduceIdx)
      expect(beforeReduce).toContain('.orca-ud-table tbody tr')
      expect(beforeReduce).toContain('.orca-ud-model-bar-fill')
      expect(beforeReduce).toContain('.orca-ud-limit-bar-fill')
      expect(fromReduce).toContain('.orca-ud-table tbody tr')
      expect(fromReduce).toContain('.orca-ud-model-bar-fill')
      expect(fromReduce).toContain('.orca-ud-limit-bar-fill')
      const reduceTransitions = Array.from(
        fromReduce.matchAll(/transition:\s*([^;]+);/g),
        (match) => match[1]?.trim()
      )
      expect(reduceTransitions.length).toBeGreaterThanOrEqual(2)
      expect(reduceTransitions.every((val) => val === 'none !important')).toBe(true)
    } finally {
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  })

  it('user_focus_moved_during_exit_is_not_stolen_by_return_focus', async () => {
    const renderHarness = (showHost: boolean): React.JSX.Element => (
      <TooltipProvider>
        <div>
          <button type="button" data-testid="usage-b8-opener">
            Open usage
          </button>
          <input type="text" data-testid="usage-b8-next-field" aria-label="Next field" />
          {showHost ? <UsageDashboardModalHost /> : null}
        </div>
      </TooltipProvider>
    )
    const view = render(renderHarness(true))

    const opener = screen.getByTestId('usage-b8-opener')
    const nextField = screen.getByTestId('usage-b8-next-field')
    opener.focus()
    act(() => useUsageDashboardStore.getState().openDashboard())
    await screen.findByRole('dialog')

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      act(() => useUsageDashboardStore.getState().closeDashboard())
      expect(screen.getByTestId('usage-dashboard-modal-host').getAttribute('data-fm-state')).toBe(
        'exiting'
      )

      // During the 280ms exit window, user focuses an external control.
      act(() => {
        vi.advanceTimersByTime(80)
      })
      nextField.focus()
      expect(document.activeElement).toBe(nextField)

      // Once exit finishes, return-focus must consume the pending target and keep nextField focused.
      act(() => {
        vi.advanceTimersByTime(FORK_DURATION_EXIT_MS)
      })
      await act(async () => {})
      expect(screen.queryByTestId('usage-dashboard-modal-host')).toBeNull()
      expect(document.activeElement).toBe(nextField)
      expect(peekUsageDashboardReturnFocus()).toBeNull()

      // Host unmount cleanup during exit must also respect external active focus.
      opener.focus()
      act(() => useUsageDashboardStore.getState().openDashboard())
      act(() => useUsageDashboardStore.getState().closeDashboard())
      nextField.focus()
      view.rerender(renderHarness(false))
      expect(document.activeElement).toBe(nextField)
      expect(peekUsageDashboardReturnFocus()).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('close_without_external_focus_still_restores_opener_and_rapid_reopen_recaptures', async () => {
    const nativeGetComputedStyle = window.getComputedStyle.bind(window)
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const styles = nativeGetComputedStyle(el, pseudo)
      const slot = el.getAttribute?.('data-slot')
      if (slot !== 'dialog-content' && slot !== 'dialog-overlay') {
        return styles
      }
      return new Proxy(styles, {
        get(target, prop) {
          if (prop === 'animationName') {
            return el.getAttribute('data-state') === 'closed'
              ? 'orca-fm-fade-out'
              : 'orca-fm-modal-enter'
          }
          const value = Reflect.get(target, prop, target)
          return typeof value === 'function' ? value.bind(target) : value
        }
      })
    })

    render(
      <TooltipProvider>
        <div>
          <button type="button" data-testid="usage-preserve-opener">
            Open usage
          </button>
          <UsageDashboardModalHost />
        </div>
      </TooltipProvider>
    )

    const opener = screen.getByTestId('usage-preserve-opener')
    opener.focus()
    act(() => useUsageDashboardStore.getState().openDashboard())
    const firstDialog = await screen.findByRole('dialog')

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      // Closing without moving focus to another control restores opener once exit settles.
      opener.blur()
      act(() => useUsageDashboardStore.getState().closeDashboard())
      act(() => {
        vi.advanceTimersByTime(FORK_DURATION_EXIT_MS - 1)
      })
      expect(document.activeElement).not.toBe(opener)
      act(() => {
        vi.advanceTimersByTime(1)
      })
      expect(screen.queryByTestId('usage-dashboard-modal-host')).toBeNull()
      expect(document.activeElement).toBe(opener)

      // Rapid reopen during exit cancels stale restore and recaptures focus inside the modal.
      act(() => useUsageDashboardStore.getState().openDashboard())
      const reopenedDialog = document.querySelector<HTMLElement>('[data-ud-modal="true"]')
      expect(reopenedDialog).not.toBeNull()
      expect(reopenedDialog).not.toBe(firstDialog)

      fireEvent.keyDown(window, { key: 'U', code: 'KeyU', ctrlKey: true, shiftKey: true })
      expect(useUsageDashboardStore.getState().open).toBe(false)
      act(() => {
        vi.advanceTimersByTime(100)
      })
      fireEvent.keyDown(window, { key: 'U', code: 'KeyU', ctrlKey: true, shiftKey: true })
      expect(useUsageDashboardStore.getState().open).toBe(true)
      expect(document.querySelector('[data-ud-modal="true"]')).toBe(reopenedDialog)
      expect(reopenedDialog?.contains(document.activeElement)).toBe(true)

      act(() => {
        vi.advanceTimersByTime(FORK_DURATION_EXIT_MS)
      })
      expect(reopenedDialog?.contains(document.activeElement)).toBe(true)

      fireEvent.keyDown(window, { key: 'U', code: 'KeyU', ctrlKey: true, shiftKey: true })
      act(() => {
        vi.advanceTimersByTime(FORK_DURATION_EXIT_MS)
      })
      expect(screen.queryByTestId('usage-dashboard-modal-host')).toBeNull()
      expect(document.activeElement).toBe(opener)
    } finally {
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  })
})
