// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import type { ProviderAccountsSnapshot } from '@/runtime/provider-accounts/observations/runtime-provider-accounts-client'
import type {
  ProviderRateLimits,
  RateLimitState
} from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { UsageDashboardEnvironmentDescriptor } from './usage-dashboard-client'
import type { LimitsEnvironmentSource } from './usage-dashboard-limits-model'
import { UsageDashboardLimitsView } from './UsageDashboardLimitsView'

const mockStream = vi.hoisted(() => {
  const states = new Map<
    string,
    {
      snapshot: ProviderAccountsSnapshot | null
      failure: 'unreachable' | 'usage-not-published' | 'accounts-managed-by-desktop' | null
    }
  >()
  const listeners = new Map<string, Set<() => void>>()
  return {
    states,
    listeners,
    reset: () => {
      states.clear()
      listeners.clear()
    },
    emit: (
      envId: string,
      state: {
        snapshot: ProviderAccountsSnapshot | null
        failure: 'unreachable' | 'usage-not-published' | 'accounts-managed-by-desktop' | null
      }
    ) => {
      states.set(envId, state)
      listeners.get(envId)?.forEach((fn) => fn())
    }
  }
})

vi.mock('@/runtime/provider-accounts/observations/owner-accounts-stream', () => ({
  subscribeOwnerAccounts: vi.fn((envId: string, listener: () => void) => {
    let set = mockStream.listeners.get(envId)
    if (!set) {
      set = new Set()
      mockStream.listeners.set(envId, set)
    }
    set.add(listener)
    return () => {
      set?.delete(listener)
    }
  }),
  readOwnerAccounts: vi.fn((envId: string) => mockStream.states.get(envId) ?? null),
  currentOwnerAccountsStream: vi.fn((envId: string) => ({ id: envId })),
  applyOwnerAccountsSnapshot: vi.fn((envId: string, snapshot: ProviderAccountsSnapshot) => {
    mockStream.emit(envId, { snapshot, failure: null })
  })
}))

const FIXED_NOW_MS = Date.UTC(2026, 11, 15, 10, 0, 0)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(FIXED_NOW_MS)
})

afterEach(() => {
  cleanup()
  mockStream.reset()
  vi.useRealTimers()
})

function makeEmptyRateLimits(overrides: Partial<RateLimitState> = {}): RateLimitState {
  return {
    claude: null,
    codex: null,
    gemini: null,
    opencodeGo: null,
    kimi: null,
    minimax: null,
    grok: null,
    antigravity: null,
    cursor: null,
    copilot: null,
    zcode: null,
    muse: null,
    deepseek: null,
    minimaxCookieConfigured: false,
    minimaxApiKeyConfigured: false,
    opencodeGoApiKeyConfigured: false,
    grokAuthConfigured: false,
    cursorAuthConfigured: false,
    copilotAuthConfigured: false,
    claudeTarget: { runtime: 'host', wslDistro: null },
    codexTarget: { runtime: 'host', wslDistro: null },
    inactiveClaudeAccounts: [],
    inactiveCodexAccounts: [],
    ...overrides
  }
}

function makeProviderLimit(
  provider: ProviderRateLimits['provider'],
  usedPercent: number,
  resetsAt: number,
  planType: string | null = null
): ProviderRateLimits {
  return {
    provider,
    session: {
      usedPercent,
      windowMinutes: 300,
      resetsAt,
      resetDescription: null
    },
    weekly: {
      usedPercent: Math.min(100, usedPercent + 10),
      windowMinutes: 10_080,
      resetsAt: resetsAt + 86_400_000 * 3,
      resetDescription: null
    },
    planType,
    updatedAt: FIXED_NOW_MS,
    error: null,
    status: 'ok'
  }
}

function makeAccountsSnapshot(rateLimits: RateLimitState): ProviderAccountsSnapshot {
  return {
    claude: {
      accounts: [],
      activeAccountId: null,
      activeAccountIdsByRuntime: { host: null, wsl: {} }
    },
    codex: {
      accounts: [],
      activeAccountId: null,
      activeAccountIdsByRuntime: { host: null, wsl: {} }
    },
    rateLimits
  }
}

describe('UsageDashboardLimitsView', () => {
  it('groups rate limits by host and filters by provider', () => {
    const resetAt = FIXED_NOW_MS + 2 * 3_600_000 + 20 * 60_000
    const environments: UsageDashboardEnvironmentDescriptor[] = [
      { id: 'local', label: 'home-win10', kind: 'local', online: true },
      { id: 'env-sih', label: 'SIH-D-2114', kind: 'remote', online: true }
    ]
    const sources: LimitsEnvironmentSource[] = [
      {
        id: 'local',
        label: 'home-win10',
        kind: 'local',
        online: true,
        rateLimits: makeEmptyRateLimits({
          antigravity: makeProviderLimit('antigravity', 28, resetAt),
          codex: makeProviderLimit('codex', 42, resetAt, 'Plus')
        })
      },
      {
        id: 'env-sih',
        label: 'SIH-D-2114',
        kind: 'remote',
        online: true,
        rateLimits: makeEmptyRateLimits({
          claude: makeProviderLimit('claude', 32, resetAt, 'Max'),
          codex: makeProviderLimit('codex', 16, resetAt, 'Pro')
        })
      }
    ]

    const { rerender } = render(
      <UsageDashboardLimitsView
        environments={environments}
        envFilter="all"
        providerFilter="all"
        sourcesOverride={sources}
      />
    )

    const localGroup = document.querySelector<HTMLElement>('[data-limits-env="local"]')
    const remoteGroup = document.querySelector<HTMLElement>('[data-limits-env="env-sih"]')
    if (!localGroup || !remoteGroup) {
      throw new Error('Expected both local and remote limits groups to render')
    }

    expect(within(localGroup).getByText('home-win10')).toBeTruthy()
    expect(within(localGroup).getByText('Antigravity')).toBeTruthy()
    expect(within(localGroup).getByText('Codex')).toBeTruthy()
    expect(within(localGroup).getByText(/72% left/)).toBeTruthy()
    expect(within(localGroup).getByText(/58% left/)).toBeTruthy()
    expect(within(localGroup).getAllByText(/resets in/i).length).toBeGreaterThan(0)

    expect(within(remoteGroup).getByText('SIH-D-2114')).toBeTruthy()
    expect(within(remoteGroup).getByText('Claude')).toBeTruthy()
    expect(within(remoteGroup).getByText(/68% left/)).toBeTruthy()
    expect(within(remoteGroup).getByText(/84% left/)).toBeTruthy()

    // Filtering by single provider shows only matching provider cards & groups.
    rerender(
      <UsageDashboardLimitsView
        environments={environments}
        envFilter="all"
        providerFilter="antigravity"
        sourcesOverride={sources}
      />
    )
    expect(document.querySelector('[data-limits-env="local"]')).not.toBeNull()
    expect(document.querySelector('[data-limits-env="env-sih"]')).toBeNull()
    expect(screen.getByText('Antigravity')).toBeTruthy()
    expect(screen.queryByText('Codex')).toBeNull()
    expect(screen.queryByText('Claude')).toBeNull()
  })

  it('subscribes to live remote accounts stream without implicit mount force refresh', async () => {
    const resetAt = FIXED_NOW_MS + 3_600_000
    const prevRefresh = useAppStore.getState().refreshRateLimits
    const localRefreshSpy = vi.fn(async () => undefined)
    useAppStore.setState({ refreshRateLimits: localRefreshSpy })

    try {
      mockStream.states.set('env-fast', {
        snapshot: makeAccountsSnapshot(
          makeEmptyRateLimits({ codex: makeProviderLimit('codex', 25, resetAt, 'Plus') })
        ),
        failure: null
      })

      let resolveSlow!: (snap: ProviderAccountsSnapshot) => void
      const slowPromise = new Promise<ProviderAccountsSnapshot>((resolve) => {
        resolveSlow = resolve
      })
      const refreshRemoteSpy = vi.fn((envId: string) => {
        if (envId === 'env-fast') {
          return Promise.resolve(
            makeAccountsSnapshot(
              makeEmptyRateLimits({ codex: makeProviderLimit('codex', 10, resetAt, 'Pro') })
            )
          )
        }
        return slowPromise
      })
      const onConsume = vi.fn()

      const environments: UsageDashboardEnvironmentDescriptor[] = [
        { id: 'local', label: 'Local', kind: 'local', online: true },
        { id: 'env-fast', label: 'Fast Host', kind: 'remote', online: true },
        { id: 'env-slow', label: 'Slow Host', kind: 'remote', online: true }
      ]

      const { rerender } = render(
        <UsageDashboardLimitsView
          environments={environments}
          envFilter="env-fast"
          providerFilter="all"
          refreshRequest={null}
          onConsumeRefreshRequest={onConsume}
          refreshRemoteLimits={refreshRemoteSpy}
        />
      )

      // Cached stream snapshot renders immediately with zero implicit accounts.list force refresh.
      const fastGroup = document.querySelector<HTMLElement>('[data-limits-env="env-fast"]')
      expect(fastGroup).not.toBeNull()
      expect(within(fastGroup!).getByText(/75% left/)).toBeTruthy()
      expect(refreshRemoteSpy).not.toHaveBeenCalled()

      // Live stream push immediately updates displayed remaining percentage.
      act(() => {
        mockStream.emit('env-fast', {
          snapshot: makeAccountsSnapshot(
            makeEmptyRateLimits({ codex: makeProviderLimit('codex', 40, resetAt, 'Team') })
          ),
          failure: null
        })
      })
      expect(within(fastGroup!).getByText(/60% left/)).toBeTruthy()
      expect(within(fastGroup!).getByText('Team')).toBeTruthy()

      // Explicit refresh with only remote selected calls remote refresh and NEVER local refreshRateLimits.
      rerender(
        <UsageDashboardLimitsView
          environments={environments}
          envFilter="env-fast"
          providerFilter="all"
          refreshRequest={{ id: 1, mode: 'limits', force: true }}
          onConsumeRefreshRequest={onConsume}
          refreshRemoteLimits={refreshRemoteSpy}
        />
      )
      await waitFor(() => {
        expect(within(fastGroup!).getByText(/90% left/)).toBeTruthy()
      })
      expect(onConsume).toHaveBeenCalledWith(1)
      expect(refreshRemoteSpy).toHaveBeenCalledTimes(1)
      expect(refreshRemoteSpy).toHaveBeenCalledWith('env-fast')
      expect(localRefreshSpy).not.toHaveBeenCalled()

      // Switching to all and refreshing lets fast host finish independently while slow host is still pending.
      rerender(
        <UsageDashboardLimitsView
          environments={environments}
          envFilter="all"
          providerFilter="all"
          refreshRequest={{ id: 2, mode: 'limits', force: true }}
          onConsumeRefreshRequest={onConsume}
          refreshRemoteLimits={refreshRemoteSpy}
        />
      )
      await waitFor(() => {
        const slowGroup = document.querySelector<HTMLElement>('[data-limits-env="env-slow"]')
        expect(slowGroup?.textContent).toContain('Refreshing limits')
      })
      expect(localRefreshSpy).toHaveBeenCalledTimes(1)

      await act(async () => {
        resolveSlow(
          makeAccountsSnapshot(
            makeEmptyRateLimits({ claude: makeProviderLimit('claude', 50, resetAt, 'Max') })
          )
        )
      })
      await waitFor(() => {
        const slowGroup = document.querySelector<HTMLElement>('[data-limits-env="env-slow"]')
        expect(slowGroup?.textContent).toContain('50% left')
      })
    } finally {
      useAppStore.setState({ refreshRateLimits: prevRefresh })
    }
  })

  it('includes workspace-window-closed in all and never calls RPC for disconnected explicit host', () => {
    const resetAt = FIXED_NOW_MS + 3_600_000
    mockStream.states.set('env-window-closed', {
      snapshot: makeAccountsSnapshot(
        makeEmptyRateLimits({ codex: makeProviderLimit('codex', 20, resetAt, 'Pro') })
      ),
      failure: null
    })
    const refreshRemoteSpy = vi.fn(async () => makeAccountsSnapshot(makeEmptyRateLimits()))
    const environments: UsageDashboardEnvironmentDescriptor[] = [
      {
        id: 'env-window-closed',
        label: 'Window Closed Host',
        kind: 'remote',
        online: true,
        connectionState: 'workspace-window-closed'
      },
      {
        id: 'env-offline',
        label: 'Offline Host',
        kind: 'remote',
        online: false,
        connectionState: 'disconnected'
      }
    ]

    // N1: workspace-window-closed host is included in 'all' and subscribed; disconnected host is skipped.
    const { rerender } = render(
      <UsageDashboardLimitsView
        environments={environments}
        envFilter="all"
        providerFilter="all"
        refreshRemoteLimits={refreshRemoteSpy}
      />
    )
    expect(document.querySelector('[data-limits-env="env-window-closed"]')?.textContent).toContain(
      '80% left'
    )
    expect(document.querySelector('[data-limits-env="env-offline"]')).toBeNull()
    expect(mockStream.listeners.get('env-window-closed')?.size ?? 0).toBe(1)
    expect(mockStream.listeners.get('env-offline')?.size ?? 0).toBe(0)

    // B6: Explicitly selecting disconnected host shows readable offline state and never subscribes or calls RPC.
    rerender(
      <UsageDashboardLimitsView
        environments={environments}
        envFilter="env-offline"
        providerFilter="all"
        refreshRequest={{ id: 7, mode: 'limits', force: true }}
        refreshRemoteLimits={refreshRemoteSpy}
      />
    )
    const offlineGroup = document.querySelector<HTMLElement>('[data-limits-env="env-offline"]')
    expect(offlineGroup).not.toBeNull()
    expect(offlineGroup?.textContent).toContain('currently offline')
    expect(mockStream.listeners.get('env-offline')?.size ?? 0).toBe(0)
    expect(refreshRemoteSpy).not.toHaveBeenCalled()
  })
})
