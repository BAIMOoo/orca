import type { Bot } from '../../../../shared/bot-types'
import type { BotChatOrigin, BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem, BotItemStatus } from '../../../../shared/bots/bot-items'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../shared/worktree/types'
import type { MinimalSidebarSettledFailureCredit } from './minimal-sidebar-settled-failure-credit'

export type MinimalSidebarSplitView = 'bots' | 'status'
export type MinimalSidebarView = MinimalSidebarSplitView | 'working'

/** Single five-state lifecycle ranked strictly: needs_you > failed > working > done_unread > idle. */
export type MinimalSidebarStatus = 'needs_you' | 'failed' | 'working' | 'done_unread' | 'idle'

export type MinimalSidebarRowSettledState = 'unread' | 'viewed' | 'settled'

export type MinimalSidebarRowKind = 'session' | 'closed_session' | 'chat' | 'bot_home'

export type MinimalSidebarDeviceScope = 'all' | ExecutionHostId

export type MinimalSidebarDeviceKind = 'all' | 'local' | 'runtime' | 'ssh'

export type MinimalSidebarDeviceHiddenReason = 'manual' | 'auto-ssh-config'

export type MinimalStatusCounts = {
  readonly needsYou: number
  readonly failed: number
  readonly working: number
  readonly doneUnread: number
  readonly urgent: number
}

export type MinimalTone = 'yellow' | 'red' | 'blue' | 'green'

export type MinimalDeviceDotTone = MinimalTone | 'online' | 'off'

export type MinimalUrgentTone = MinimalTone

export type MinimalSidebarDeviceDescriptor = {
  readonly id: ExecutionHostId
  readonly kind: Exclude<MinimalSidebarDeviceKind, 'all'>
  readonly label: string
  readonly defaultLabel: string
  readonly fullName: string
  readonly hasAlias: boolean
  readonly online: boolean
  readonly targetRemoved?: boolean
  readonly sshTargetId?: string
  readonly runtimeEnvironmentId?: string
  readonly hiddenReason?: MinimalSidebarDeviceHiddenReason
}

export type MinimalSidebarDevice = {
  readonly id: MinimalSidebarDeviceScope
  readonly kind: MinimalSidebarDeviceKind
  readonly label: string
  readonly defaultLabel: string
  readonly fullName: string
  readonly hasAlias: boolean
  readonly online: boolean
  readonly targetRemoved?: boolean
  readonly sshTargetId?: string
  readonly runtimeEnvironmentId?: string
  readonly hiddenReason?: MinimalSidebarDeviceHiddenReason
  readonly counts: MinimalStatusCounts
  readonly urgentCount: number
  readonly dotTone: MinimalDeviceDotTone
  readonly countTone: MinimalUrgentTone | null
}

export type MinimalSidebarAgentPaneRef = {
  readonly tabId: string
  readonly paneKey: string
}

export type MinimalSidebarAttributedItem = {
  readonly uid: string
  readonly number: number
  readonly title: string
  readonly itemStatus: BotItemStatus
  readonly status: MinimalSidebarStatus
  readonly summary: string
  readonly question?: string
  readonly unread: boolean
  readonly lastActivityAt: number
  readonly item: BotItem
}

export type MinimalSidebarClosedSession = {
  readonly sessionId: string
  readonly providerSessionId?: string
  readonly workspaceId: string
  readonly hostId: ExecutionHostId
  readonly physicalHostId?: ExecutionHostId
  readonly projectKey: string
  readonly projectName: string
  readonly branchBadge?: string
  readonly title: string
  readonly agent?: string
  readonly isStructuredChat?: boolean
  readonly filePath?: string
  readonly resumeCommand?: string
  readonly hostPairingRevision?: number
  readonly path: string
  readonly lastActivityAt?: number
  readonly closedAt: number
}

export type MinimalSidebarTarget =
  | {
      readonly kind: 'session'
      readonly worktreeId: string
      readonly hostId: ExecutionHostId
      readonly tabId: string
      readonly paneKey: string
      readonly sessionId: string | null
      readonly providerSessionId?: string | null
      readonly isStructuredChat: boolean
      readonly agent?: string
      readonly worktree?: Worktree
    }
  | {
      readonly kind: 'closed_session'
      readonly sessionId: string
      readonly providerSessionId?: string
      readonly workspaceId: string
      readonly hostId: ExecutionHostId
      readonly physicalHostId?: ExecutionHostId
      readonly agent?: string
      readonly isStructuredChat?: boolean
      readonly filePath?: string
      readonly resumeCommand?: string
      readonly cwd?: string
      readonly hostPairingRevision?: number
    }
  | { readonly kind: 'chat'; readonly bot: Bot; readonly chat: BotChatTreeChat }
  | { readonly kind: 'bot_home'; readonly bot: Bot }

export type MinimalSidebarRow = {
  readonly id: string
  readonly settlementKey?: string
  readonly kind: MinimalSidebarRowKind
  readonly origin?: BotChatOrigin
  readonly isHomeChat?: boolean
  readonly isTopicChat?: boolean
  readonly isFusedBot?: boolean
  readonly isPinned?: boolean
  readonly projectKey?: string
  readonly projectName?: string
  readonly branchBadge?: string
  readonly sessionId?: string | null
  readonly contextLabel?: string
  readonly botKey: string | null
  readonly botId?: string | null
  readonly botName: string | null
  readonly attributedItems?: readonly MinimalSidebarAttributedItem[]
  readonly hostId: ExecutionHostId
  readonly hostLabel: string
  readonly title: string
  readonly summary: string
  readonly question?: string
  readonly status: MinimalSidebarStatus
  readonly endedWithoutCompletion?: boolean
  readonly settledState?: MinimalSidebarRowSettledState
  readonly settledAt?: number
  readonly settledFailedCount?: number
  readonly settledFailedWorkerIds?: readonly string[]
  readonly unread: boolean
  readonly lastActivityAt: number
  readonly repoName: string
  readonly branch: string
  readonly path: string
  readonly selected: boolean
  readonly target: MinimalSidebarTarget
}

export type MinimalSidebarProject = {
  readonly projectKey: string
  readonly sourceKind: 'repo' | 'folder'
  readonly repo?: Repo
  readonly folder?: FolderWorkspace
  readonly name: string
  readonly path: string
  readonly hostId: ExecutionHostId
  readonly hostLabel: string
  readonly primaryWorktreeId: string
  readonly emptyChildWorktrees: readonly Worktree[]
  readonly sessions: readonly MinimalSidebarRow[]
  readonly highestStatus: MinimalSidebarStatus
  readonly counts: MinimalStatusCounts
  readonly lastActivityAt: number
}

export type MinimalSidebarFallbackFailedWorker = {
  readonly worktreeIdentity: string
  readonly worktreeId: string
  readonly lastActivityAt: number
}

export type MinimalSidebarBotSummary = {
  readonly botKey: string
  readonly bot: Bot
  readonly name: string
  readonly hostId: ExecutionHostId
  readonly hostLabel: string
  readonly homePath?: string
  readonly offline: boolean
  readonly paused?: boolean
  readonly lastActivityAt?: number
  readonly sidebarIndex: number
  readonly listedNeedsOwner: number
  readonly fallbackStatus: MinimalSidebarStatus
  readonly homeStatus: MinimalSidebarStatus
  readonly fallbackUnread: boolean
  readonly fallbackWorkerCounts?: {
    readonly needsYou: number
    readonly failed: number
    readonly working: number
  }
  readonly fallbackFailedWorkers?: readonly MinimalSidebarFallbackFailedWorker[]
  readonly fallbackFailedLatestAt?: number
  readonly active: boolean
}

export type MinimalSidebarBotGroup = {
  readonly bot: MinimalSidebarBotSummary
  readonly homeRow: MinimalSidebarRow | null
  readonly topicRows: readonly MinimalSidebarRow[]
  readonly rows: readonly MinimalSidebarRow[]
  readonly unassignedItems?: readonly MinimalSidebarAttributedItem[]
  readonly settledFailureCredits?: readonly MinimalSidebarSettledFailureCredit[]
  readonly counts: MinimalStatusCounts
  readonly dotStatus: MinimalSidebarStatus
  readonly countTone: MinimalUrgentTone | null
  readonly priority: number
  readonly lastActivityAt: number
}

export type MinimalSidebarFallbackGroupKey = 'unboundBotSessions' | 'personalProjectSessions'
export type MinimalSidebarSectionFoldKey =
  | 'archive'
  | 'settledBotChats'
  | 'inactiveBots'
  | MinimalSidebarFallbackGroupKey

export type MinimalSidebarFolds = {
  readonly archive: boolean
  readonly settledBotChats: boolean
  readonly inactiveBots: boolean
  readonly unboundBotSessions?: boolean
  readonly personalProjectSessions?: boolean
  readonly openBotKeys: Readonly<Record<string, boolean>>
  readonly hasExplicitBotFolds: boolean
  readonly collapsedProjectKeys: Readonly<Record<string, boolean>>
}

export type MinimalSidebarSettlementMaps = {
  readonly unsettledRows?: Readonly<Record<string, number>>
  readonly settledRows?: Readonly<Record<string, number>>
}

export type MinimalSidebarSettledBotChatMeta = {
  readonly chatId: string
  readonly botKey: string
  readonly botId: string
  readonly botName: string
  readonly hostId: ExecutionHostId
  readonly title: string
  readonly origin?: BotChatOrigin
  readonly originLabel?: string
  readonly path?: string
  readonly settledAt: number
  readonly settledFailedCount?: number
  readonly settledFailedWorkerIds?: readonly string[]
}

export type MinimalSidebarPrefs = {
  readonly version?: number
  readonly view: MinimalSidebarView
  readonly splitRatio?: Readonly<Partial<Record<MinimalSidebarSplitView, number>>>
  readonly fuseProjectBots: boolean
  readonly manualOrder?: MinimalSidebarManualOrder
  readonly activeDevice: MinimalSidebarDeviceScope
  readonly folds: MinimalSidebarFolds
  readonly unsettledRows: Readonly<Record<string, number>>
  readonly settledRows: Readonly<Record<string, number>>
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
