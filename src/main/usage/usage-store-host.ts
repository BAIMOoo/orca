import type { UsageDashboardProviderId } from '../../shared/usage-dashboard/types'
import type { AgentTokenUsageDaily } from '../../shared/telemetry/schemas/telemetry-agent-token-usage-schema'
import type { UsageWorktreeRef } from './worktree-attribution/usage-worktree-metadata'

export type UsageWorktreeCatalog = {
  repoIds: string[]
  worktreesByRepo: [string, UsageWorktreeRef[]][]
}

export type UsageTelemetryHost = {
  isEnabled(): Promise<boolean>
  capture(totals: AgentTokenUsageDaily): Promise<boolean>
}

export type UsageDashboardDirtyHint = {
  provider: UsageDashboardProviderId
  reason: string
}

export type UsageStoreHost = {
  subscribeDashboardDirtyHints?(listener: (hint: UsageDashboardDirtyHint) => void): () => void
  signal: AbortSignal
  userDataPath: string
  readCatalog(): Promise<UsageWorktreeCatalog>
  claudeProfileDirs(): Promise<string[]>
  openCodeAccountDataDirs(): Promise<string[]>
  telemetry: UsageTelemetryHost
}
