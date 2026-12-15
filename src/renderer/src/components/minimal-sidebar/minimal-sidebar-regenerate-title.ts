import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { useWorkspaceAgents } from '@/components/bots/bot-workspace'
import { selectVisibleAgentOrchestration } from '@/runtime/agent-orchestration/visible-agent-orchestration'
import { useStructuredAgentSessionHostCapabilityState } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import { regenerateStructuredAgentSessionName } from '@/runtime/native-chat/naming/structured-agent-session-name-regeneration'
import {
  resolveStructuredAgentSessionOwner,
  structuredAgentSessionOwnerForTab,
  structuredAgentSessionTargetForHost
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import { useRuntimeHostStatusSelector } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY as REGEN_CAP } from '../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { Bot } from '../../../../shared/bot-types'
import { OWNER_UNMADE_HOME_ID } from '../../../../shared/bots/bot-chat-tree-homes'
import { botHomeOfSession, botHomePlaceholderAccount } from '../../../../shared/bots/bot-home-of'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget as Target } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { MinimalSidebarRow } from './minimal-sidebar-types'

const NOOP = (): void => {}
const ZERO = (): number => 0
type Feed = ReturnType<typeof getStructuredAgentSessionStatusFeed>
type Opts = { active?: boolean; namingRegenerating?: boolean }

export type RegenerateTitleSource = {
  worktreeId: string
  sessionId: string | null | undefined
  tabId?: string
  customTitle?: string | null
  paneKey?: string
  fallbackOwner?: ExecutionHostId | null
  bot?: Bot | null
}
type Source = RegenerateTitleSource

const realId = (raw: string | null | undefined): string | null => {
  const id = raw?.trim()
  return id && id !== OWNER_UNMADE_HOME_ID && botHomePlaceholderAccount(id) === null ? id : null
}
const isHome = (bot: Bot | null | undefined, id: string): boolean => {
  const v = bot?.shareViewer
  return Boolean(
    bot &&
    (botHomeOfSession(bot, id) !== null ||
      v?.ownerHomeSessionId === id ||
      v?.teammates.some((p) => p.homeSessionId === id))
  )
}
const isWorker = (s: AppState, id: string, paneKey?: string): boolean => {
  const vis = selectVisibleAgentOrchestration(s)
  const hit = (k: string) => Boolean(vis[k] || s.agentStatusByPaneKey?.get(k)?.orchestration)
  return hit(chatPaneKey(id)) || Boolean(paneKey && paneKey !== chatPaneKey(id) && hit(paneKey))
}
const feedStateOf = (feed: Feed | null, id: string | null): number =>
  !feed || !id
    ? 0
    : feed.getNamingSnapshot().get(id)?.conversationNameSource === 'user'
      ? 2
      : Number(feed.getNamingActive(id) === true)

export function minimalSidebarRowToRegenerateSource(row: MinimalSidebarRow): Source | null {
  const t = row.target
  const home = row.kind === 'bot_home' || row.isHomeChat || row.origin === 'home'
  if (home || t.kind === 'bot_home') {
    return null
  }
  if (t.kind === 'session') {
    const { worktreeId, tabId, sessionId, hostId, paneKey } = t
    return t.isStructuredChat && sessionId
      ? { worktreeId, tabId, sessionId, fallbackOwner: hostId, paneKey }
      : null
  }
  if (t.kind === 'closed_session') {
    const owner = t.physicalHostId ?? t.hostId
    return t.isStructuredChat === false
      ? null
      : { worktreeId: t.workspaceId, sessionId: t.sessionId, fallbackOwner: owner }
  }
  const { bot, chat } = t
  const skip = Boolean(chat.run || chat.origin === 'home' || chat.homeOf !== undefined)
  const id =
    skip || isHome(bot, chat.chatId) ? null : realId(chat.liveSessionId) || realId(chat.chatId)
  return id ? { worktreeId: folderWorkspaceKey(bot.folderWorkspaceId), sessionId: id, bot } : null
}

export function resolveRegenerateTitleTarget(src: Source | null, s: AppState, b: readonly Bot[]) {
  const id = !src || src.customTitle?.trim() ? null : realId(src.sessionId)
  if (!src || !id) {
    return null
  }
  const tab = s.unifiedTabsByWorktree?.[src.worktreeId]?.find((e) => {
    const same = e.id === src.tabId || (e.contentType === 'agent-session' && e.entityId === id)
    return same && (!src.bot || structuredAgentSessionOwnerForTab(s, e) === src.bot.hostId)
  })
  const fallback = src.fallbackOwner ?? resolveStructuredAgentSessionOwner(s, src.worktreeId)
  const owner = src.bot?.hostId ?? (tab ? structuredAgentSessionOwnerForTab(s, tab) : fallback)
  const target = structuredAgentSessionTargetForHost(owner)
  const locked = Boolean(tab?.customLabel?.trim()) || isHome(src.bot, id)
  const bad = locked || b.some((x) => isHome(x, id)) || isWorker(s, id, src.paneKey)
  return owner && target && !bad ? { sessionId: id, owner, target } : null
}

export const isStructuredSessionBlockedFromRegenerate = (target: Target, id: string): boolean =>
  feedStateOf(getStructuredAgentSessionStatusFeed(target), id) !== 0

export async function regenerateChatTitle(target: Target, id: string, t: Translate) {
  const ok = await regenerateStructuredAgentSessionName(target, id).catch(() => false)
  toast.info(
    ok
      ? t('minimalSidebar.regenerateTitleQueued', 'Started regenerating title')
      : t('minimalSidebar.regenerateTitleKept', "Couldn't regenerate title. Current title kept.")
  )
  return ok
}

export function useStructuredChatRegenerateTitle(src: Source | null, opts?: Opts) {
  const t = useTranslate()
  const active = opts?.active !== false && src !== null
  const bots = useWorkspaceAgents(active ? src.worktreeId : null)
  const encoded = useAppStore((s) => {
    const r = active ? resolveRegenerateTitleTarget(src, s, bots) : null
    return r ? `${r.owner}\0${r.sessionId}` : null
  })
  const [owner, sessionId] = encoded ? encoded.split('\0') : [null, null]
  const target = useMemo(() => structuredAgentSessionTargetForHost(owner), [owner])
  const support = useStructuredAgentSessionHostCapabilityState(target, REGEN_CAP)
  const envId = target?.kind === 'environment' ? target.environmentId : null
  const offline = useRuntimeHostStatusSelector(envId, (e) => Boolean(e && !e.status))
  const feed = target ? getStructuredAgentSessionStatusFeed(target) : null
  useEffect(() => (sessionId ? feed?.activate() : undefined), [feed, sessionId])
  const sub = useCallback(
    (l: () => void) => (feed && sessionId ? feed.subscribeSession(sessionId, l) : NOOP),
    [feed, sessionId]
  )
  const state = useSyncExternalStore(sub, () => feedStateOf(feed, sessionId), ZERO)
  const regenerating = state === 1 || opts?.namingRegenerating === true
  const visible = Boolean(target && sessionId) && state !== 2 && !offline && support === 'supported'
  const regenerate = () =>
    visible && !regenerating && target && sessionId
      ? regenerateChatTitle(target, sessionId, t)
      : Promise.resolve(false)
  return { visible, regenerating, regenerate }
}
