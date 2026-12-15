import { describe, expect, it, vi } from 'vitest'
import type { ClaudeUsageSnapshot } from '../../../../shared/agent-usage/analytics/claude-usage-types'
import type { CodexUsageSnapshot } from '../../../../shared/agent-usage/analytics/codex-usage-types'
import {
  queryUsageDashboardAcrossEnvironments,
  type UsageDashboardClientDeps,
  type UsageDashboardEnvironmentDescriptor
} from './usage-dashboard-client'
import type { UsageDashboardQueryResponse } from './usage-dashboard-contract'

const NOW_MS = new Date(2026, 11, 15, 16, 0, 0, 0).getTime()

const ENVIRONMENTS: readonly UsageDashboardEnvironmentDescriptor[] = [
  { id: 'local', label: 'home-win10', kind: 'local', online: true },
  { id: 'env-mac', label: 'Mac Mini', kind: 'remote', online: true }
]

function makeLocalResponse(range: '24h' | '7d'): UsageDashboardQueryResponse {
  const bucketKey = range === '24h' ? '2026-12-15T15' : '2026-12-15'
  const bucketStartMs =
    range === '24h'
      ? new Date(2026, 11, 15, 15, 0, 0, 0).getTime()
      : new Date(2026, 11, 15, 0, 0, 0, 0).getTime()
  return {
    schemaVersion: 1,
    generatedAtMs: NOW_MS,
    range,
    scope: 'orca',
    granularity: range === '24h' ? 'hour' : 'day',
    totalSessionCount: 10,
    totals: {
      uncachedInputTokens: 5_000_000,
      cacheReadTokens: 90_000_000,
      cacheWriteTokens: 0,
      outputTokens: 1_000_000,
      reasoningTokens: 0,
      totalProcessedTokens: 96_000_000,
      costUsd: 30,
      cacheSavingsUsd: 200,
      hasUnpricedModels: false
    },
    providers: [
      {
        provider: 'antigravity',
        sessionCount: 10,
        uncachedInputTokens: 5_000_000,
        cacheReadTokens: 90_000_000,
        cacheWriteTokens: 0,
        outputTokens: 1_000_000,
        reasoningTokens: 0,
        totalProcessedTokens: 96_000_000,
        costUsd: 30,
        cacheSavingsUsd: 200,
        hasUnpricedModels: false
      }
    ],
    series: [
      {
        bucketKey,
        bucketStartMs,
        byProvider: {
          antigravity: { tokens: 96_000_000, costUsd: 30, cacheSavingsUsd: 200 }
        },
        totalTokens: 96_000_000,
        totalCostUsd: 30
      }
    ],
    models: [
      {
        provider: 'antigravity',
        model: 'gemini-4-neon',
        rawModels: ['gemini-4-neon-xhigh'],
        sessionCount: 10,
        uncachedInputTokens: 5_000_000,
        cacheReadTokens: 90_000_000,
        cacheWriteTokens: 0,
        outputTokens: 1_000_000,
        reasoningTokens: 0,
        totalProcessedTokens: 96_000_000,
        costUsd: 30,
        cacheSavingsUsd: 200,
        unpriced: false
      }
    ],
    diagnostics: {
      zstFilesScanned: 0,
      zstFilesSkipped: 0,
      corruptFilesSkipped: 0,
      scanDurationMs: 8
    }
  }
}

const LEGACY_CLAUDE_SNAPSHOT: ClaudeUsageSnapshot = {
  scanState: {
    enabled: true,
    isScanning: false,
    lastScanStartedAt: NOW_MS - 1000,
    lastScanCompletedAt: NOW_MS,
    lastScanError: null,
    hasAnyClaudeData: true
  },
  summary: {
    scope: 'orca',
    range: '7d',
    sessions: 6,
    turns: 42,
    zeroCacheReadTurns: 1,
    inputTokens: 2_000_000,
    outputTokens: 500_000,
    cacheReadTokens: 40_000_000,
    cacheWriteTokens: 1_500_000,
    cacheReuseRate: 0.95,
    estimatedCostUsd: 45,
    hasUnpricedModels: false,
    topModel: 'claude-opus-4-5',
    topProject: 'orca',
    hasAnyClaudeData: true
  },
  daily: [
    {
      day: '2026-12-15',
      inputTokens: 2_000_000,
      outputTokens: 500_000,
      cacheReadTokens: 40_000_000,
      cacheWriteTokens: 1_500_000
    }
  ],
  modelBreakdown: [
    {
      key: 'claude-opus-4-5',
      label: 'claude-opus-4-5',
      sessions: 6,
      turns: 42,
      inputTokens: 2_000_000,
      outputTokens: 500_000,
      cacheReadTokens: 40_000_000,
      cacheWriteTokens: 1_500_000,
      estimatedCostUsd: 45
    }
  ],
  projectBreakdown: [],
  recentSessions: []
}

const LEGACY_CODEX_SNAPSHOT: CodexUsageSnapshot = {
  scanState: {
    enabled: true,
    isScanning: false,
    lastScanStartedAt: NOW_MS - 1000,
    lastScanCompletedAt: NOW_MS,
    lastScanError: null,
    hasAnyCodexData: true
  },
  summary: {
    scope: 'orca',
    range: '7d',
    sessions: 4,
    events: 30,
    inputTokens: 12_000_000,
    cachedInputTokens: 10_000_000,
    outputTokens: 500_000,
    reasoningOutputTokens: 100_000,
    totalTokens: 12_500_000,
    estimatedCostUsd: 12,
    hasUnpricedModels: false,
    topModel: 'gpt-6.3-astra-xhigh',
    topProject: 'orca',
    hasAnyCodexData: true
  },
  daily: [
    {
      day: '2026-12-15',
      inputTokens: 12_000_000,
      cachedInputTokens: 10_000_000,
      outputTokens: 500_000,
      reasoningOutputTokens: 100_000,
      totalTokens: 12_500_000
    }
  ],
  modelBreakdown: [
    {
      key: 'gpt-6.3-astra-xhigh',
      label: 'gpt-6.3-astra-xhigh',
      sessions: 4,
      events: 30,
      inputTokens: 12_000_000,
      cachedInputTokens: 10_000_000,
      outputTokens: 500_000,
      reasoningOutputTokens: 100_000,
      totalTokens: 12_500_000,
      estimatedCostUsd: 12,
      hasInferredPricing: false
    }
  ],
  projectBreakdown: [],
  recentSessions: []
}

describe('usage-dashboard-client', () => {
  it('degrades legacy remotes gracefully on 24h and 7d', async () => {
    const queryRemoteDashboard = vi.fn()
    const queryRemoteLegacy = vi.fn(async () => ({
      claude: LEGACY_CLAUDE_SNAPSHOT,
      codex: LEGACY_CODEX_SNAPSHOT
    }))

    const deps: UsageDashboardClientDeps = {
      queryLocalDashboard: vi.fn(async (req) =>
        makeLocalResponse(req.range === '24h' ? '24h' : '7d')
      ),
      queryLocalLegacy: vi.fn(async () => ({})),
      checkRemoteCapabilities: vi.fn(async () => ({
        supportsDashboard: false,
        supportsLegacyAnalytics: true
      })),
      queryRemoteDashboard,
      queryRemoteLegacy
    }

    // 24h skips legacy remote with a lightweight notice while keeping local data intact.
    const res24h = await queryUsageDashboardAcrossEnvironments({
      envFilter: 'all',
      environments: ENVIRONMENTS,
      request: { range: '24h', scope: 'orca', provider: 'all', nowMs: NOW_MS },
      deps
    })
    expect(queryRemoteDashboard).not.toHaveBeenCalled()
    expect(queryRemoteLegacy).not.toHaveBeenCalled()
    expect(res24h.data.totals.totalProcessedTokens).toBe(96_000_000)
    expect(res24h.data.totalSessionCount).toBe(10)
    expect(res24h.notices).toEqual([
      { kind: 'legacy-24h-skipped', hostId: 'env-mac', hostLabel: 'Mac Mini' }
    ])

    // 7d falls back to legacy usage.call, normalizes token breakdowns & model names, and merges cleanly.
    const res7d = await queryUsageDashboardAcrossEnvironments({
      envFilter: 'all',
      environments: ENVIRONMENTS,
      request: { range: '7d', scope: 'orca', provider: 'all', nowMs: NOW_MS },
      deps
    })
    expect(queryRemoteLegacy).toHaveBeenCalledTimes(1)
    expect(res7d.notices).toEqual([
      { kind: 'legacy-degraded', hostId: 'env-mac', hostLabel: 'Mac Mini' }
    ])
    // 96M (local antigravity) + 44M (legacy claude) + 12.5M (legacy codex, uncached=2M+cached=10M+output=0.5M)
    expect(res7d.data.totals.totalProcessedTokens).toBe(152_500_000)
    expect(res7d.data.totals.uncachedInputTokens).toBe(5_000_000 + 2_000_000 + 2_000_000)
    expect(res7d.data.totals.cacheReadTokens).toBe(90_000_000 + 40_000_000 + 10_000_000)
    expect(res7d.data.totals.cacheWriteTokens).toBe(1_500_000)
    expect(res7d.data.totals.costUsd).toBe(30 + 45 + 12)
    expect(res7d.data.totalSessionCount).toBe(20)
    expect(res7d.data.models.map((m) => m.model).sort()).toEqual([
      'claude-opus-4-5',
      'gemini-4-neon',
      'gpt-6.3-astra'
    ])
    const dayBucket = res7d.data.series.find((b) => b.bucketKey === '2026-12-15')
    expect(dayBucket?.totalTokens).toBe(152_500_000)
    expect(dayBucket?.byProvider.claude?.tokens).toBe(44_000_000)
    expect(dayBucket?.byProvider.codex?.tokens).toBe(12_500_000)
  })

  it('keeps local data visible when a remote host query fails', async () => {
    const deps: UsageDashboardClientDeps = {
      queryLocalDashboard: vi.fn(async () => makeLocalResponse('24h')),
      queryLocalLegacy: vi.fn(async () => ({})),
      checkRemoteCapabilities: vi.fn(async () => {
        throw new Error('Request timed out')
      }),
      queryRemoteDashboard: vi.fn(),
      queryRemoteLegacy: vi.fn()
    }

    const result = await queryUsageDashboardAcrossEnvironments({
      envFilter: 'all',
      environments: ENVIRONMENTS,
      request: { range: '24h', scope: 'orca', provider: 'all', nowMs: NOW_MS },
      deps
    })

    expect(result.data.totals.totalProcessedTokens).toBe(96_000_000)
    expect(result.notices).toEqual([
      {
        kind: 'host-failed',
        hostId: 'env-mac',
        hostLabel: 'Mac Mini',
        detail: 'Request timed out'
      }
    ])
  })
})
