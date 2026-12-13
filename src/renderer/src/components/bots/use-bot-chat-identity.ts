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
  | { readonly kind: 'home'; readonly homeOf: BotHomeOf }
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
  if (!sessionId || isBotGroupMemberSession(sessionId)) {
    return null
  }
  const directHome = botHomeOfSession(bot, sessionId)
  if (directHome !== null) {
    return { kind: 'home', homeOf: directHome }
  }
  if (botOwnsChatSession(bot, sessionId, externalConversations)) {
    return { kind: 'topic' }
  }
  // Host `bots.chats.own` (`isBotOwnChat`) authoritatively excludes leaf and nested structured workers
  // without pagination truncation; never grant `topic` from paginated `bots.chatTree`.
  const paneKey = chatPaneKey(sessionId)
  if (ownChats?.some((chat) => chat.paneKey === paneKey)) {
    return { kind: 'topic' }
  }
  // Old-host `/clear` Home continuation: catalog pointer still names root `chatId` while `origin: 'home'` tracks `liveSessionId`.
  const continuedHome = treeChats.find(
    (chat) =>
      !chat.run &&
      chat.origin === 'home' &&
      (chat.chatId === sessionId || chat.liveSessionId === sessionId)
  )
  if (continuedHome) {
    return { kind: 'home', homeOf: botHomeOfSession(bot, continuedHome.chatId) ?? 'owner' }
  }
  return null
}

/**
 * Classifies whether a session in a bot's workspace is that bot's Home Chat, a Bot Topic Chat,
 * or neither (e.g. a leaf or nested structured worker), using host-authoritative sources.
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
  const activeSessionId =
    bot !== null && sessionId && !isBotGroupMemberSession(sessionId) ? sessionId : null
  const directHome = bot && activeSessionId ? botHomeOfSession(bot, activeSessionId) : null
  const directExternal =
    bot && activeSessionId && directHome === null
      ? botOwnsChatSession(bot, activeSessionId, workspace?.externalConversations)
      : false
  const lookupBot = bot && activeSessionId && directHome === null && !directExternal ? bot : null
  const ownChats = useBotOwnChats(lookupBot)
  const isOwnTopic =
    lookupBot !== null &&
    activeSessionId !== null &&
    Boolean(ownChats?.some((chat) => chat.paneKey === chatPaneKey(activeSessionId)))
  const chatTree = useBotOwnChatTree(lookupBot && !isOwnTopic ? lookupBot : null)
  if (!bot || !activeSessionId) {
    return null
  }
  return classifyBotChatSession(
    bot,
    activeSessionId,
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
