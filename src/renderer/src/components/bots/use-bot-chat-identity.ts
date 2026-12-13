import { useMemo } from 'react'
import { isListedBotHost } from '@/lib/bot-hosts'
import { useBotOwnChats } from '@/lib/bot-own-work'
import { hostlessChatsAreLocal } from '@/lib/workspace/ownership/recorded-workspace-owner'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { useBotAvatarLook } from './bot-avatar-image'
import type { BotOutfitArt } from './bot-mascot-look'
import { botFallback } from '../../../../shared/bots/bot-avatar-fallback'
import { isBotGroupMemberSession } from '../../../../shared/bots/bot-group'
import { botHomeOfSession } from '../../../../shared/bots/bot-home-of'
import { isHostedBotChatTab } from '../../../../shared/bots/bot-home-tab'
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

export type BotChatIdentity = {
  showName?: boolean
  name: string
  src: string | null
  /** The outfit's art, drawn over `src`. */
  outfit?: BotOutfitArt | null
  fallback: string
}

// Reads nothing: no upload to load.
const NO_BOT_AVATAR: Parameters<typeof useBotAvatarLook>[0] = {
  id: '',
  hostId: LOCAL_EXECUTION_HOST_ID,
  avatar: null
}

/** The bot whose chat this is, from the catalog of the host that owns the session. */
export function useBotChatIdentity(
  workspaceId: string | null,
  sessionId: string | null,
  target: RuntimeClientTarget,
  tabId?: string
) {
  const enabled = useBotsEnabled()
  const physical = workspaceId ? physicalWorkspaceOf(workspaceId) : null
  const scope = parseWorkspaceKey(physical ?? '')
  const folderId = scope?.type === 'folder' ? scope.folderWorkspaceId : null
  const hostId = getRuntimeTargetHostId(target)
  const bots = useBots(enabled && workspaceMayHaveAgent(workspaceId))
  const resolved =
    enabled && sessionId && !isBotGroupMemberSession(sessionId)
      ? resolveWorkspaceAgent(bots, workspaceId, hostId)
      : null
  const candidate = resolved && isListedBotHost(resolved.catalogHostId) ? resolved.agent : null
  const catalogHostId = resolved?.catalogHostId ?? hostId
  const workspace = useAppStore((state) =>
    candidate && folderId ? selectFolderWorkspaceOnHost(state, folderId, catalogHostId) : undefined
  )
  const hostedTopicTab = useAppStore((state) => {
    if (!candidate || !workspaceId || !sessionId) {
      return false
    }
    const tabs = state.unifiedTabsByWorktree[workspaceId]
    if (!tabs?.length) {
      return false
    }
    const hostlessLocal = hostlessChatsAreLocal(state, workspaceId)
    return tabs.some(
      (tab) =>
        (!tabId || tab.id === tabId) &&
        tab.entityId === sessionId &&
        isHostedBotChatTab(tab, candidate, hostlessLocal)
    )
  })
  const confirmedDirectly =
    candidate !== null &&
    sessionId !== null &&
    (botOwnsChatSession(candidate, sessionId, workspace?.externalConversations) ||
      botHomeOfSession(candidate, sessionId) !== null ||
      hostedTopicTab)
  const ownChats = useBotOwnChats(candidate && !confirmedDirectly ? candidate : null)
  if (!candidate || !sessionId) {
    return null
  }
  if (confirmedDirectly) {
    return candidate
  }
  const paneKey = chatPaneKey(sessionId)
  return ownChats?.some((chat) => chat.paneKey === paneKey) ? candidate : null
}

export function useBotChatOwner(
  props: Pick<NativeChatStructuredViewProps, 'tabId' | 'sessionId' | 'target'>
) {
  const ownerWorktreeId = useNativeChatTabOwnerWorktreeId(props.tabId)
  const turnBot = useBotChatIdentity(ownerWorktreeId, props.sessionId, props.target, props.tabId)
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
