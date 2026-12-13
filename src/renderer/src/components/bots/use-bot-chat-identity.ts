import { useMemo } from 'react'
import { isListedBotHost } from '@/lib/bot-hosts'
import { useBotOwnChats } from '@/lib/bot-own-work'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { useBotAvatarLook } from './bot-avatar-image'
import type { BotOutfitArt } from './bot-mascot-look'
import { botFallback } from '../../../../shared/bots/bot-avatar-fallback'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { isBotGroupMemberSession } from '../../../../shared/bots/bot-group'
import { botHomeOfSession, type BotHomeOf } from '../../../../shared/bots/bot-home-of'
import type { BotRowLineChat } from '../../../../shared/bots/bot-row-line'
import {
  resolveWorkspaceAgent,
  workspaceMayHaveAgent
} from '../../../../shared/bots/workspace-agent-resolution'
import { physicalWorkspaceOf } from '../../../../shared/workspace/identity/person-workspace-key'
import { useNativeChatTabOwnerWorktreeId } from '../native-chat/pane/ownership/use-native-chat-tab-owner'
import type { NativeChatStructuredViewProps } from '../native-chat/native-chat-view-types'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { botOwnsChatSession } from '../../../../shared/bots/bot-chat-identity'
import { selectFolderWorkspaceOnHost } from '../../store/folder-workspaces/folder-workspace-record-index'
import { useBotOwnChatTree } from './use-bot-chat-tree'

export type BotChatIdentity = {
  showName?: boolean
  name: string
  src: string | null
  /** The outfit's art, drawn over `src`. */
  outfit?: BotOutfitArt | null
  fallback: string
}

export type BotChatSessionRole =
  | { readonly kind: 'home'; readonly homeOf: BotHomeOf | null }
  | { readonly kind: 'topic' }

// Reads nothing: no upload to load.
const NO_BOT_AVATAR: Parameters<typeof useBotAvatarLook>[0] = {
  id: '',
  hostId: LOCAL_EXECUTION_HOST_ID,
  avatar: null
}

function classifyBotChatSession(
  bot: Bot,
  sessionId: string,
  externalConversations: readonly unknown[] | undefined,
  ownChats: readonly BotRowLineChat[] | undefined,
  treeChats: readonly BotChatTreeChat[]
): BotChatSessionRole | null {
  if (isBotGroupMemberSession(sessionId)) {
    return null
  }
  const directHome = botHomeOfSession(bot, sessionId)
  if (directHome !== null) {
    return { kind: 'home', homeOf: directHome }
  }
  if (botOwnsChatSession(bot, sessionId, externalConversations)) {
    return { kind: 'topic' }
  }
  const paneKey = chatPaneKey(sessionId)
  const treeChat = treeChats.find(
    (chat) => !chat.run && (chat.chatId === sessionId || chat.liveSessionId === sessionId)
  )
  // Old-host /clear continuation of a Home chat: catalog pointer may still name the root `chatId`.
  if (treeChat && (treeChat.origin === 'home' || treeChat.homeOf !== undefined)) {
    const continuedHome =
      botHomeOfSession(bot, treeChat.chatId) ?? (treeChat.origin === 'home' ? 'owner' : null)
    return { kind: 'home', homeOf: continuedHome }
  }
  // Structured workers in a Bot Home workspace keep their own session identity,
  // including non-leaf workers retained in `tree.chats` to nest their own sub-workers.
  const isTreeWorker = treeChats.some(
    (chat) =>
      chat.running.some((worker) => worker.paneKey === paneKey) ||
      chat.finished.some((worker) => worker.paneKey === paneKey)
  )
  if (isTreeWorker) {
    return null
  }
  if (ownChats?.some((chat) => chat.paneKey === paneKey) || treeChat) {
    return { kind: 'topic' }
  }
  return null
}

/**
 * Classifies whether a session in a bot's workspace is that bot's Home Chat, a Bot Topic Chat,
 * or neither (e.g. a structured worker or background run), using host-authoritative records.
 */
export function useBotChatSessionRole(
  bot: Bot | null,
  sessionId: string | null,
  workspaceId: string | null
): BotChatSessionRole | null {
  const physical = workspaceId ? physicalWorkspaceOf(workspaceId) : null
  const scope = parseWorkspaceKey(physical ?? '')
  const folderId =
    scope?.type === 'folder' ? scope.folderWorkspaceId : (bot?.folderWorkspaceId ?? null)
  const workspace = useAppStore((state) =>
    bot && folderId ? selectFolderWorkspaceOnHost(state, folderId, bot.hostId) : undefined
  )
  const validSession = bot !== null && sessionId !== null && !isBotGroupMemberSession(sessionId)
  const directHome = validSession ? botHomeOfSession(bot, sessionId) : null
  const directExternal =
    validSession && directHome === null
      ? botOwnsChatSession(bot, sessionId, workspace?.externalConversations)
      : false
  const lookupBot = validSession && directHome === null && !directExternal ? bot : null
  const ownChats = useBotOwnChats(lookupBot)
  const chatTree = useBotOwnChatTree(lookupBot)
  if (!validSession) {
    return null
  }
  return classifyBotChatSession(
    bot,
    sessionId,
    workspace?.externalConversations,
    ownChats,
    chatTree.chats
  )
}

/** The bot whose chat this is, from the catalog of the host that owns the session. */
export function useBotChatIdentity(
  workspaceId: string | null,
  sessionId: string | null,
  target: RuntimeClientTarget
): Bot | null {
  const enabled = useBotsEnabled()
  const hostId = getRuntimeTargetHostId(target)
  const bots = useBots(enabled && workspaceMayHaveAgent(workspaceId))
  const resolved =
    enabled && sessionId && !isBotGroupMemberSession(sessionId)
      ? resolveWorkspaceAgent(bots, workspaceId, hostId)
      : null
  const candidate = resolved && isListedBotHost(resolved.catalogHostId) ? resolved.agent : null
  const role = useBotChatSessionRole(candidate, sessionId, workspaceId)
  return role ? candidate : null
}

export function useBotChatOwner(
  props: Pick<NativeChatStructuredViewProps, 'tabId' | 'sessionId' | 'target'>
) {
  const ownerWorktreeId = useNativeChatTabOwnerWorktreeId(props.tabId)
  const turnBot = useBotChatIdentity(ownerWorktreeId, props.sessionId, props.target)
  const { src, outfit } = useBotAvatarLook(turnBot ?? NO_BOT_AVATAR)
  // Keyed on what it shows, not the Bot object: a re-read bot is a new object, and a new identity here
  // would re-render every mounted row of the chat.
  const name = turnBot?.name ?? null
  const fallback = turnBot ? botFallback(turnBot) : null
  const identity = useMemo<BotChatIdentity | null>(
    () => (name !== null && fallback !== null ? { name, src, outfit, fallback } : null),
    [name, src, outfit, fallback]
  )
  return { ownerWorktreeId, turnBot: identity, bot: turnBot }
}
