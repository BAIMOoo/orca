import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { MinimalSidebarReadLedger } from './minimal-sidebar-read-ledger'
import type {
  MinimalSidebarArchiveBaseline,
  MinimalSidebarClosedSession,
  MinimalSidebarDeviceScope,
  MinimalSidebarFolds,
  MinimalSidebarSettledBotChatMeta,
  MinimalSidebarSplitView,
  MinimalSidebarView
} from './minimal-sidebar-types'

export type MinimalSidebarSettlementMaps = {
  readonly resurfacedBotTopicKeys?: readonly string[]
  readonly settledBotChats?: Readonly<Record<string, MinimalSidebarSettledBotChatMeta>>
  readonly readLedger?: MinimalSidebarReadLedger
  readonly closedSessions?: Readonly<Record<string, MinimalSidebarClosedSession>>
  readonly unsettledRows?: Readonly<Record<string, number>>
  readonly settledRows?: Readonly<Record<string, number>>
  readonly settledRowBaselines?: Readonly<Record<string, MinimalSidebarArchiveBaseline>>
}

export type MinimalSidebarPrefs = {
  readonly resurfacedBotTopicKeys?: readonly string[]
  readonly readLedger?: MinimalSidebarReadLedger
  readonly legacyViewedRows?: Readonly<Record<string, number>>
  readonly version?: number
  readonly view: MinimalSidebarView
  readonly splitRatio?: Readonly<Partial<Record<MinimalSidebarSplitView, number>>>
  readonly fuseProjectBots: boolean
  readonly manualOrder?: MinimalSidebarManualOrder
  readonly activeDevice: MinimalSidebarDeviceScope
  readonly folds: MinimalSidebarFolds
  readonly unsettledRows: Readonly<Record<string, number>>
  readonly settledRows: Readonly<Record<string, number>>
  readonly settledRowBaselines?: Readonly<Record<string, MinimalSidebarArchiveBaseline>>
  readonly openSettledKeys: readonly string[]
  readonly settledBotChats: Readonly<Record<string, MinimalSidebarSettledBotChatMeta>>
  readonly closedSessions: Readonly<Record<string, MinimalSidebarClosedSession>>
  readonly deviceAliases: Readonly<Record<string, string>>
  readonly hiddenHostIds: readonly ExecutionHostId[]
  readonly unhiddenHostIds: readonly ExecutionHostId[]
}

export type MinimalSidebarManualOrder = {
  readonly projects: readonly string[]
  readonly sessionsByProject: Readonly<Record<string, readonly string[]>>
  readonly unboundBotSessions: readonly string[]
  readonly bots: readonly string[]
  readonly topicsByBot: Readonly<Record<string, readonly string[]>>
  readonly personalSessionsInBots: readonly string[]
}
