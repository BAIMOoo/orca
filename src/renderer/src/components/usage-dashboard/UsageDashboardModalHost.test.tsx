// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { UsageDashboardClientDeps } from './usage-dashboard-client'
import type {
  UsageDashboardQueryRequest,
  UsageDashboardQueryResponse
} from './usage-dashboard-contract'
import { USAGE_DASHBOARD_SCOPE_STORAGE_KEY, useUsageDashboardStore } from './usage-dashboard-store'
import UsageDashboardModal from './UsageDashboardModal'
import { UsageDashboardModalHost } from './UsageDashboardModalHost'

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
        <UsageDashboardModal clientDeps={deps} />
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
})
