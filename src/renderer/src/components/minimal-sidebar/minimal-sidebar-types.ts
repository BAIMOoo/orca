import type { Bot } from '../../../../shared/bot-types'
import type { BotChatOrigin, BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem, BotItemStatus } from '../../../../shared/bots/bot-items'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

export type MinimalSidebarView = 'status' | 'bots'

export type MinimalSidebarStatus = 'failed' | 'needs_you' | 'done_unread' | 'working' | 'idle'

export type MinimalSidebarRowSettledState = 'unread' | 'viewed' | 'settled'

export type MinimalSidebarRowKind = 'item' | 'chat' | 'bot_home' | 'worktree'

export type MinimalSidebarWorkspaceKind = 'main' | 'folder' | 'workspace' | 'temp'

export type MinimalSidebarDeviceScope = 'all' | ExecutionHostId

export type MinimalStatusCounts = {
  readonly failed: number
  readonly needsYou: number
  readonly doneUnread: number
  readonly working: number
  readonly urgent: number
}

export type MinimalTone = 'red' | 'yellow' | 'green' | 'blue'

export type MinimalDeviceDotTone = MinimalTone | 'online' | 'off'

export type MinimalUrgentTone = 'red' | 'yellow' | 'green'

export type MinimalSidebarDeviceDescriptor = {
  readonly id: ExecutionHostId
  readonly label: string
  readonly fullName: string
  readonly online: boolean
}

export type MinimalSidebarDevice = {
  readonly id: MinimalSidebarDeviceScope
  readonly label: string
  readonly fullName: string
  readonly online: boolean
  readonly counts: MinimalStatusCounts
  readonly urgentCount: number
  readonly dotTone: MinimalDeviceDotTone
  readonly countTone: MinimalUrgentTone | null
}

export type MinimalSidebarAgentPaneRef = {
  readonly tabId: string
  readonly paneKey: string
}

export type MinimalSidebarTarget =
  | { readonly kind: 'item'; readonly bot: Bot; readonly uid: string; readonly item: BotItem }
  | { readonly kind: 'chat'; readonly bot: Bot; readonly chat: BotChatTreeChat }
  | { readonly kind: 'bot_home'; readonly bot: Bot; readonly preferLastActiveTab?: boolean }
  | {
      readonly kind: 'worktree'
      readonly worktreeId: string
      readonly hostId: ExecutionHostId
      readonly agentPane?: MinimalSidebarAgentPaneRef
    }

export type MinimalSidebarRow = {
  readonly id: string
  readonly kind: MinimalSidebarRowKind
  readonly workspaceKind?: MinimalSidebarWorkspaceKind
  readonly isTemporaryWorktree: boolean
  readonly origin?: BotChatOrigin
  readonly itemNumber?: number
  readonly itemStatus?: BotItemStatus
  readonly contextLabel?: string
  readonly botKey: string | null
  readonly botName: string | null
  readonly hostId: ExecutionHostId
  readonly hostLabel: string
  readonly title: string
  readonly summary: string
  readonly question?: string
  readonly status: MinimalSidebarStatus
  readonly settledState?: MinimalSidebarRowSettledState
  readonly unread: boolean
  readonly lastActivityAt: number
  readonly repoName: string
  readonly branch: string
  readonly path: string
  readonly selected: boolean
  readonly target: MinimalSidebarTarget
}

export type MinimalSidebarBotSummary = {
  readonly botKey: string
  readonly bot: Bot
  readonly name: string
  readonly hostId: ExecutionHostId
  readonly hostLabel: string
  readonly offline: boolean
  readonly paused?: boolean
  readonly lastActivityAt?: number
  readonly sidebarIndex: number
  readonly listedNeedsOwner: number
  readonly fallbackStatus: MinimalSidebarStatus
  readonly homeStatus: MinimalSidebarStatus
  readonly fallbackUnread: boolean
  readonly active: boolean
}

export type MinimalSidebarBotGroup = {
  readonly bot: MinimalSidebarBotSummary
  readonly rows: readonly MinimalSidebarRow[]
  readonly counts: MinimalStatusCounts
  readonly dotStatus: MinimalSidebarStatus
  readonly countTone: MinimalUrgentTone | null
  readonly priority: number
  readonly lastActivityAt: number
}

export type MinimalSidebarStatusBuckets = {
  readonly attention: readonly MinimalSidebarRow[]
  readonly failedCount: number
  readonly needsYouCount: number
  readonly doneUnread: readonly MinimalSidebarRow[]
  readonly working: readonly MinimalSidebarRow[]
  readonly archive: readonly MinimalSidebarRow[]
}

export type MinimalSidebarSectionFoldKey = 'needs' | 'done' | 'working' | 'archive' | 'inactiveBots'

export type MinimalSidebarFolds = {
  readonly needs: boolean
  readonly done: boolean
  readonly working: boolean
  readonly archive: boolean
  readonly inactiveBots: boolean
  readonly openBotKeys: Readonly<Record<string, boolean>>
  readonly hasExplicitBotFolds: boolean
}

export type MinimalSidebarSettlementMaps = {
  readonly unsettledRows?: Readonly<Record<string, number>>
  readonly settledRows?: Readonly<Record<string, number>>
}

export type MinimalSidebarPrefs = {
  readonly version?: number
  readonly view: MinimalSidebarView
  readonly onlyAttention: boolean
  readonly showTempWorktrees: boolean
  readonly activeDevice: MinimalSidebarDeviceScope
  readonly folds: MinimalSidebarFolds
  readonly unsettledRows: Readonly<Record<string, number>>
  readonly settledRows: Readonly<Record<string, number>>
}
