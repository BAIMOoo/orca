// @vitest-environment happy-dom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  ProviderRateLimits,
  RateLimitState
} from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import type { UsageDashboardEnvironmentDescriptor } from './usage-dashboard-client'
import type { LimitsEnvironmentSource } from './usage-dashboard-limits-model'
import { UsageDashboardLimitsView } from './UsageDashboardLimitsView'

afterEach(cleanup)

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
    updatedAt: Date.now(),
    error: null,
    status: 'ok'
  }
}

describe('UsageDashboardLimitsView', () => {
  it('groups rate limits by host and filters by provider', () => {
    const resetAt = Date.now() + 2 * 3_600_000 + 20 * 60_000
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
        refreshNonce={0}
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
        refreshNonce={0}
        sourcesOverride={sources}
      />
    )
    expect(document.querySelector('[data-limits-env="local"]')).not.toBeNull()
    expect(document.querySelector('[data-limits-env="env-sih"]')).toBeNull()
    expect(screen.getByText('Antigravity')).toBeTruthy()
    expect(screen.queryByText('Codex')).toBeNull()
    expect(screen.queryByText('Claude')).toBeNull()
  })
})
