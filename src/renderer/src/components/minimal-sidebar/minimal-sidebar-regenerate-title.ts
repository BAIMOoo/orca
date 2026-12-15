import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import { useWorkspaceAgents } from '@/components/bots/bot-workspace'
import { selectVisibleAgentOrchestration } from '@/runtime/agent-orchestration/visible-agent-orchestration'
import { readWorkerAutoClose } from '@/runtime/agent-orchestration/worker-auto-close'
import { readLocalRuntimeCapabilitiesOrUnknown } from '@/runtime/hosts/capabilities/local-runtime-capabilities'
import {
  sharedBotHostFor,
  useSharedBotHosts
} from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { useStructuredAgentSessionHostCapabilityState as useCap } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import { regenerateStructuredAgentSessionName } from '@/runtime/native-chat/naming/structured-agent-session-name-regeneration'
import {
  resolveStructuredAgentSessionOwner,
  structuredAgentSessionOwnerForTab,
  structuredAgentSessionTargetForHost
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import { readCachedRuntimeEnvironmentCapability } from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { useRuntimeHostStatusSelector } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { STRUCTURED_AGENT_SESSION_REGENERATE_NAME_RUNTIME_CAPABILITY as REGEN_CAP } from '../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import { BOTS_SHARE_WORKSPACES_CAPABILITY as SHARE_WS_CAP } from '../../../../shared/bot-runtime-capabilities'
import type { Bot } from '../../../../shared/bot-types'
import { OWNER_UNMADE_HOME_ID } from '../../../../shared/bots/bot-chat-tree-homes'
import { botHomeOfSession, botHomePlaceholderAccount } from '../../../../shared/bots/bot-home-of'
import { resolveWorkspaceAgent } from '../../../../shared/bots/workspace-agent-resolution'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget as Target } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { MinimalSidebarRow } from './minimal-sidebar-types'

const [NOOP, ZERO] = [(): void => {}, (): number => 0]
// Feed naming state: 0 unknown (pre-snapshot/disconnected), 1 idle, 2 active, 3 user-locked.
const [UNKNOWN, IDLE, ACTIVE, LOCKED, IN_FLIGHT_MS] = [0, 1, 2, 3, 8_000]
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
const [inFlight, listeners] = [new Map<string, () => void>(), new Set<() => void>()]
const keyOf = (t: Target, id: string) => `${getRuntimeTargetHostId(t)}\0${id}`
const notify = () => listeners.forEach((l) => l())
const hasShareWsSync = (t: Target) =>
  t.kind === 'local'
    ? readLocalRuntimeCapabilitiesOrUnknown()?.includes(SHARE_WS_CAP) === true
    : readCachedRuntimeEnvironmentCapability(t.environmentId, SHARE_WS_CAP) === true
const snapSig = (f: Feed, id: string) => {
  const n = f.getNamingSnapshot().get(id)
  return `${n?.conversationName ?? ''}\0${n?.conversationNameSource ?? ''}\0${n?.namingError?.failedAt ?? ''}`
}
const realId = (raw: string | null | undefined) => {
  const id = raw?.trim()
  return id && id !== OWNER_UNMADE_HOME_ID && botHomePlaceholderAccount(id) === null ? id : null
}
const isHome = (b: Bot | null | undefined, id: string) =>
  Boolean(
    b &&
    (botHomeOfSession(b, id) ||
      b.shareViewer?.ownerHomeSessionId === id ||
      b.shareViewer?.teammates.some((p) => p.homeSessionId === id))
  )
const isWorker = (s: AppState, id: string, paneKey?: string) => {
  const vis = selectVisibleAgentOrchestration(s)
  const hit = (k: string) => Boolean(vis[k] || s.agentStatusByPaneKey?.get(k)?.orchestration)
  return hit(chatPaneKey(id)) || Boolean(paneKey && paneKey !== chatPaneKey(id) && hit(paneKey))
}
const feedStateOf = (f: Feed | null, id: string | null) => {
  const a = f && id ? f.getNamingActive(id) : null
  if (a === null || !f || !id) {
    return UNKNOWN
  }
  return f.getNamingSnapshot().get(id)?.conversationNameSource === 'user' ? LOCKED : 1 + Number(a)
}
function beginInFlight(target: Target, id: string) {
  const key = keyOf(target, id)
  if (inFlight.has(key)) {
    return null
  }
  const feed = getStructuredAgentSessionStatusFeed(target)
  const prevSig = snapSig(feed, id)
  let [rpcDone, observed, release, unsub] = [false, false, NOOP, NOOP]
  let timer: ReturnType<typeof setTimeout> | undefined
  const clear = () => {
    if (inFlight.get(key) === clear) {
      inFlight.delete(key)
      clearTimeout(timer)
      unsub()
      release()
      notify()
    }
  }
  const changed = () => feed.getNamingActive(id) === true || snapSig(feed, id) !== prevSig
  inFlight.set(key, clear)
  release = feed.activate()
  unsub = feed.subscribeSession(id, () => {
    observed ||= changed()
    if (observed && rpcDone) {
      clear()
    }
  })
  notify()
  return (accepted: boolean) => {
    if (rpcDone || inFlight.get(key) !== clear) {
      return
    }
    rpcDone = true
    if (!accepted || observed || changed()) {
      clear()
      return
    }
    // Start silent-exit fallback only after acceptance so slow paired RPCs stay locked until settled.
    timer = setTimeout(clear, IN_FLIGHT_MS)
  }
}
export function minimalSidebarRowToRegenerateSource(row: MinimalSidebarRow): Source | null {
  const t = row.target
  if (row.kind === 'bot_home' || row.isHomeChat || row.origin === 'home' || t.kind === 'bot_home') {
    return null
  }
  if (t.kind === 'session') {
    const { worktreeId, tabId, sessionId, hostId: fallbackOwner, paneKey } = t
    return t.isStructuredChat && sessionId
      ? { worktreeId, tabId, sessionId, fallbackOwner, paneKey }
      : null
  }
  if (t.kind === 'closed_session') {
    const fallbackOwner = t.physicalHostId ?? t.hostId
    return t.isStructuredChat === false
      ? null
      : { worktreeId: t.workspaceId, sessionId: t.sessionId, fallbackOwner }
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
  const { worktreeId, tabId, bot, fallbackOwner, paneKey } = src
  const tab = s.unifiedTabsByWorktree?.[worktreeId]?.find(
    (e) =>
      (e.id === tabId || (e.contentType === 'agent-session' && e.entityId === id)) &&
      (!bot || structuredAgentSessionOwnerForTab(s, e) === bot.hostId)
  )
  const fb = fallbackOwner ?? resolveStructuredAgentSessionOwner(s, worktreeId)
  const owner = bot?.hostId ?? (tab ? structuredAgentSessionOwnerForTab(s, tab) : fb)
  const target = structuredAgentSessionTargetForHost(owner)
  const locked = Boolean(tab?.customLabel?.trim()) || isHome(bot, id)
  if (!owner || !target || locked || b.some((x) => isHome(x, id)) || isWorker(s, id, paneKey)) {
    return null
  }
  const wsBot = bot ?? resolveWorkspaceAgent(b, worktreeId, owner)?.agent
  const sharedViewer = Boolean(wsBot?.shareViewer) || sharedBotHostFor(target) !== null
  return { sessionId: id, owner, target, sharedViewer }
}
export const isStructuredSessionBlockedFromRegenerate = (t: Target, id: string, shared = false) =>
  feedStateOf(getStructuredAgentSessionStatusFeed(t), id) !== IDLE ||
  inFlight.has(keyOf(t, id)) ||
  (shared && !hasShareWsSync(t))
export const isChatTitleRegenerateInFlight = (t: Target | null, id: string | null | undefined) =>
  Boolean(t && id && inFlight.has(keyOf(t, id)))
export const subscribeChatTitleRegenerateInFlight = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}
export async function requestChatTitleRegeneration(target: Target, id: string) {
  if (getStructuredAgentSessionStatusFeed(target).getNamingActive(id) === true) {
    return null
  }
  const finish = beginInFlight(target, id)
  if (!finish) {
    return null
  }
  const ok = await regenerateStructuredAgentSessionName(target, id).catch(() => false)
  finish(ok)
  return ok
}
export async function regenerateChatTitle(target: Target, id: string, t: Translate) {
  const ok = await requestChatTitleRegeneration(target, id)
  if (ok === null) {
    return false
  }
  toast.info(
    ok
      ? t('minimalSidebar.regenerateTitleRequested', 'Title regeneration requested')
      : t('minimalSidebar.regenerateTitleUnavailable', "Couldn't request title regeneration")
  )
  return ok
}
export function useStructuredChatRegenerateTitle(src: Source | null, opts?: Opts) {
  const t = useTranslate()
  const active = opts?.active !== false && src !== null
  const bots = useWorkspaceAgents(active ? src.worktreeId : null)
  useSharedBotHosts()
  const encoded = useAppStore((s) => {
    const r = active ? resolveRegenerateTitleTarget(src, s, bots) : null
    return r ? `${r.owner}\0${r.sessionId}\0${r.sharedViewer ? '1' : '0'}` : null
  })
  const [owner, sessionId, sharedFlag] = encoded?.split('\0') ?? [null, null, '0']
  const target = useMemo(() => structuredAgentSessionTargetForHost(owner), [owner])
  const shared = sharedFlag === '1' || Boolean(target && sharedBotHostFor(target))
  const cap = useCap(target, REGEN_CAP, false, true)
  const wsCap = useCap(shared ? target : null, SHARE_WS_CAP, false, true)
  const envId = target?.kind === 'environment' ? target.environmentId : null
  const offline = useRuntimeHostStatusSelector(envId, (e) => Boolean(e && !e.status))
  const feed = target ? getStructuredAgentSessionStatusFeed(target) : null
  useEffect(() => (sessionId ? feed?.activate() : undefined), [feed, sessionId])
  const sub = useCallback(
    (l: () => void) => {
      if (!feed || !sessionId) {
        return NOOP
      }
      const [offFeed, offInFlight] = [
        feed.subscribeSession(sessionId, l),
        subscribeChatTitleRegenerateInFlight(l)
      ]
      return () => (offFeed(), offInFlight())
    },
    [feed, sessionId]
  )
  const key = target && sessionId ? keyOf(target, sessionId) : null
  const snap = () => (feedStateOf(feed, sessionId) << 1) | Number(Boolean(key && inFlight.has(key)))
  const packed = useSyncExternalStore(sub, snap, ZERO)
  const [state, pending] = [packed >> 1, (packed & 1) === 1]
  const shareOk = !shared || wsCap === 'supported'
  const wk = active && key && !offline && cap === 'supported' && shareOk ? key : null
  const [clearKey, setClearKey] = useState<string | null>(null)
  useEffect(() => {
    setClearKey(null)
    if (!wk || !target || !sessionId) {
      return
    }
    let live = true
    void readWorkerAutoClose(target, { sessionId }).then((s) => live && !s && setClearKey(wk))
    return () => {
      live = false
    }
  }, [wk, target, sessionId])
  const regenerating = state === ACTIVE || opts?.namingRegenerating === true
  const disabled = regenerating || pending
  const visible = wk !== null && clearKey === wk && state > UNKNOWN && state < LOCKED
  const regenerate = () =>
    visible && !disabled && target && sessionId
      ? regenerateChatTitle(target, sessionId, t)
      : Promise.resolve(false)
  return { visible, disabled, regenerating, regenerate }
}
