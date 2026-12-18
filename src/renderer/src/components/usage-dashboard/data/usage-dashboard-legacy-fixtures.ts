import type { ClaudeUsageSnapshot } from '../../../../../shared/agent-usage/analytics/claude-usage-types'
import type { CodexUsageSnapshot } from '../../../../../shared/agent-usage/analytics/codex-usage-types'
import type { UsageDashboardQueryResponse } from '../usage-dashboard-contract'
import { FIXED_TEST_NOW_MS, makeReportBlock } from './usage-dashboard-test-fixtures'

export function makeLegacyCodexSnapshot(options: {
  readonly day: string
  readonly sessions: number
  readonly inputTokens: number
  readonly cachedInputTokens?: number
  readonly outputTokens?: number
  readonly reasoningOutputTokens?: number
  readonly costUsd: number
}): CodexUsageSnapshot {
  const cached = options.cachedInputTokens ?? 0
  const output = options.outputTokens ?? 0
  const reasoning = options.reasoningOutputTokens ?? 0
  const totalTokens = options.inputTokens + output
  return {
    scanState: {
      enabled: true,
      isScanning: false,
      lastScanStartedAt: 1000,
      lastScanCompletedAt: 2000,
      lastScanError: null,
      hasAnyCodexData: true
    },
    summary: {
      scope: 'orca',
      range: '7d',
      sessions: options.sessions,
      events: 2,
      inputTokens: options.inputTokens,
      cachedInputTokens: cached,
      outputTokens: output,
      reasoningOutputTokens: reasoning,
      totalTokens,
      estimatedCostUsd: options.costUsd,
      hasUnpricedModels: false,
      topModel: 'gpt-6.3-astra',
      topProject: 'orca',
      hasAnyCodexData: true
    },
    daily: [
      {
        day: options.day,
        inputTokens: options.inputTokens,
        cachedInputTokens: cached,
        outputTokens: output,
        reasoningOutputTokens: reasoning,
        totalTokens
      }
    ],
    modelBreakdown: [
      {
        key: 'gpt-6.3-astra',
        label: 'gpt-6.3-astra',
        sessions: options.sessions,
        events: 2,
        inputTokens: options.inputTokens,
        cachedInputTokens: cached,
        outputTokens: output,
        reasoningOutputTokens: reasoning,
        totalTokens,
        estimatedCostUsd: options.costUsd,
        hasInferredPricing: false
      }
    ],
    projectBreakdown: [],
    recentSessions: []
  }
}

export function makeDisabledLegacyClaudeSnapshot(): ClaudeUsageSnapshot {
  return {
    scanState: {
      enabled: false,
      isScanning: false,
      lastScanStartedAt: null,
      lastScanCompletedAt: null,
      lastScanError: null,
      hasAnyClaudeData: false
    },
    summary: {
      scope: 'orca',
      range: '7d',
      sessions: 0,
      turns: 0,
      zeroCacheReadTurns: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      cacheReuseRate: null,
      estimatedCostUsd: 0,
      hasUnpricedModels: false,
      topModel: null,
      topProject: null,
      hasAnyClaudeData: false
    },
    daily: [],
    modelBreakdown: [],
    projectBreakdown: [],
    recentSessions: []
  }
}

export function makeActiveLegacyClaudeSnapshot(
  day: string,
  inputTokens: number
): ClaudeUsageSnapshot {
  const base = makeDisabledLegacyClaudeSnapshot()
  return {
    ...base,
    scanState: {
      ...base.scanState,
      enabled: true,
      lastScanStartedAt: 1000,
      lastScanCompletedAt: 2000,
      hasAnyClaudeData: true
    },
    summary: {
      ...base.summary,
      sessions: 1,
      turns: 2,
      inputTokens,
      estimatedCostUsd: 3,
      hasAnyClaudeData: true
    },
    daily: [
      {
        day,
        inputTokens,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0
      }
    ]
  }
}

export const MODERN_ANTIGRAVITY_7D_RESPONSE: UsageDashboardQueryResponse = {
  schemaVersion: 1,
  generatedAtMs: Date.UTC(2026, 11, 15, 7, 0, 0),
  range: '7d',
  scope: 'orca',
  granularity: 'day',
  totalSessionCount: 2,
  totals: {
    uncachedInputTokens: 1_000_000,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    totalProcessedTokens: 1_000_000,
    costUsd: 30,
    cacheSavingsUsd: 5,
    hasUnpricedModels: false
  },
  providers: [
    {
      provider: 'antigravity',
      sessionCount: 2,
      uncachedInputTokens: 1_000_000,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      totalProcessedTokens: 1_000_000,
      costUsd: 30,
      cacheSavingsUsd: 5,
      hasUnpricedModels: false
    }
  ],
  series: [
    {
      bucketKey: '2026-12-14',
      bucketStartMs: Date.UTC(2026, 11, 14, 0, 0, 0),
      byProvider: {},
      totalTokens: 0,
      totalCostUsd: 0
    },
    {
      bucketKey: '2026-12-15',
      bucketStartMs: Date.UTC(2026, 11, 15, 0, 0, 0),
      byProvider: { antigravity: { tokens: 1_000_000, costUsd: 30, cacheSavingsUsd: 5 } },
      totalTokens: 1_000_000,
      totalCostUsd: 30
    }
  ],
  models: [
    {
      provider: 'antigravity',
      model: 'gemini-4-neon',
      rawModels: ['gemini-4-neon'],
      sessionCount: 2,
      uncachedInputTokens: 1_000_000,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      totalProcessedTokens: 1_000_000,
      costUsd: 30,
      cacheSavingsUsd: 5,
      unpriced: false
    }
  ],
  diagnostics: { zstFilesScanned: 0, zstFilesSkipped: 0, corruptFilesSkipped: 0, scanDurationMs: 1 }
}

export function makeSanitizationLegacyResponse(): UsageDashboardQueryResponse {
  const days7 = makeReportBlock({
    scope: 'orca',
    provider: 'claude',
    version: 'tmp',
    baseTokens: 100
  }).days7!
  return {
    schemaVersion: 1,
    generatedAtMs: FIXED_TEST_NOW_MS,
    range: '7d',
    scope: 'orca',
    granularity: 'day',
    totalSessionCount: 1,
    totals: {
      uncachedInputTokens: 300,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      totalProcessedTokens: 300,
      costUsd: 2,
      cacheSavingsUsd: 0,
      hasUnpricedModels: false
    },
    providers: [
      {
        provider: 'claude',
        sessionCount: 1,
        uncachedInputTokens: 300,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        totalProcessedTokens: 300,
        costUsd: 2,
        cacheSavingsUsd: 0,
        hasUnpricedModels: false
      }
    ],
    series: days7.map((d, idx) => ({
      bucketKey: d.bucketKey,
      bucketStartMs: d.bucketStartMs,
      byProvider:
        idx === days7.length - 1 ? { claude: { tokens: 300, costUsd: 0, cacheSavingsUsd: 0 } } : {},
      totalTokens: idx === days7.length - 1 ? 300 : 0,
      totalCostUsd: 0
    })),
    models: [
      {
        provider: 'claude',
        model: 'Unknown model',
        rawModels: ['Unknown model', 'C:/private/model', '../etc/passwd'],
        sessionCount: 0,
        uncachedInputTokens: 100,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        totalProcessedTokens: 100,
        costUsd: 0,
        cacheSavingsUsd: 0,
        unpriced: true
      },
      {
        provider: 'claude',
        model: 'claude-opus-4-6',
        rawModels: ['claude-opus-4-6', 'C:/secret/path'],
        sessionCount: 2,
        uncachedInputTokens: 200,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        totalProcessedTokens: 200,
        costUsd: 2,
        cacheSavingsUsd: 0,
        unpriced: false
      }
    ],
    diagnostics: {
      zstFilesScanned: 0,
      zstFilesSkipped: 0,
      corruptFilesSkipped: 0,
      scanDurationMs: 0
    }
  }
}
