import { toast } from 'sonner'
import { activateAndRevealWorkspace } from '@/lib/workspace/activation/worktree-activation'
import { activateAiVaultStructuredSession } from '@/lib/agent-session/open/activate-ai-vault-structured-session'
import { launchAiVaultSessionInNewTab } from '@/lib/agent-session/resume/history/launch-ai-vault-session'
import { notifyAiVaultSessionQueued } from '@/components/right-sidebar/ai-vault/session-actions/ai-vault-session-launch-feedback'
import { isWebRuntimeSessionActive } from '@/runtime/web-session-tabs-sync/identity/web-runtime-session-environment'
import { translate } from '@/i18n/i18n'
import {
  isAiVaultAgent,
  type AiVaultAgent
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { agentLabel } from '../../../../shared/ai-vault/session-display/ai-vault-session-filters'
import { parseRoutableExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { MinimalSidebarTarget } from './minimal-sidebar-types'

type ClosedSessionTarget = Extract<MinimalSidebarTarget, { kind: 'closed_session' }>

async function launchCliClosedSessionOnHost(
  target: ClosedSessionTarget,
  agent: AiVaultAgent,
  command: string,
  cwd?: string
): Promise<boolean> {
  const parsedHost = parseRoutableExecutionHostId(target.hostId)
  // Guard paired runtime targets: never silently fall through to local tab creation when disconnected (N4).
  if (parsedHost?.kind === 'runtime' && !isWebRuntimeSessionActive(parsedHost.environmentId)) {
    toast.error(
      translate(
        'auto.lib.launch.agent.in.new.tab.11cce5cc77',
        'Could not launch {{value0}} in a new terminal.',
        { value0: agentLabel(agent) }
      )
    )
    return false
  }
  // Activate the workspace on the explicit target host FIRST so twin worktrees resolve to the selected host (N4).
  const activated = activateAndRevealWorkspace(target.workspaceId, {
    executionHostId: target.hostId,
    providesInitialSurface: true,
    revealInSidebar: false
  })
  if (activated === false) {
    return false
  }
  const launch = launchAiVaultSessionInNewTab({
    agent,
    worktreeId: target.workspaceId,
    command,
    ...(cwd ? { cwd } : {})
  })
  if (launch.tabId === null) {
    const outcome = await launch.runtimeLaunch
    if (outcome.status === 'failed') {
      toast.error(
        outcome.message ||
          translate(
            'auto.lib.launch.agent.in.new.tab.11cce5cc77',
            'Could not launch {{value0}} in a new terminal.',
            { value0: agentLabel(agent) }
          )
      )
      return false
    }
    notifyAiVaultSessionQueued(agent)
    return true
  }
  notifyAiVaultSessionQueued(agent)
  return true
}

async function resolveMissingCliResumeFromVault(target: ClosedSessionTarget): Promise<{
  readonly agent: AiVaultAgent
  readonly command: string
  readonly cwd?: string
} | null> {
  if (typeof window === 'undefined' || typeof window.api?.aiVault?.listSessions !== 'function') {
    return null
  }
  try {
    const listed = await window.api.aiVault.listSessions({
      executionHostScope: target.hostId,
      ...(target.cwd
        ? { scopePaths: [target.cwd], scopeOnly: true, unlimited: true }
        : { limit: 200 })
    })
    if (listed.cancelled) {
      return null
    }
    const preferredId = target.providerSessionId?.trim()
    const match =
      (preferredId
        ? listed.sessions.find(
            (candidate) =>
              !candidate.structuredSession &&
              candidate.sessionId === preferredId &&
              Boolean(candidate.resumeCommand)
          )
        : undefined) ??
      listed.sessions.find(
        (candidate) =>
          !candidate.structuredSession &&
          candidate.sessionId === target.sessionId &&
          Boolean(candidate.resumeCommand)
      )
    if (!match?.resumeCommand || !isAiVaultAgent(match.agent)) {
      return null
    }
    return {
      agent: match.agent,
      command: match.resumeCommand,
      ...(match.cwd ? { cwd: match.cwd } : {})
    }
  } catch {
    return null
  }
}

/**
 * Restores a closed session without cross-contaminating CLI and structured paths (B5/N4):
 * - Non-structured CLI sessions NEVER fall through into `activateAiVaultStructuredSession`.
 * - Missing `resumeCommand` queries AI Vault first, else activates the original workspace without auto-seeding.
 * - Paired CLI restores bind target host before launch and distinguish successful remote creation (`tabId === null`) from failure.
 */
export function openMinimalSidebarClosedSession(
  target: ClosedSessionTarget,
  onAfterOpen: () => void,
  onOpened?: () => void,
  onCancelled?: () => void
): void {
  if (target.isStructuredChat === false) {
    void (async () => {
      try {
        if (target.resumeCommand && target.agent && isAiVaultAgent(target.agent)) {
          const ok = await launchCliClosedSessionOnHost(
            target,
            target.agent,
            target.resumeCommand,
            target.cwd
          )
          if (ok) {
            onOpened?.()
            onAfterOpen()
          } else {
            onCancelled?.()
          }
          return
        }
        const resolved = await resolveMissingCliResumeFromVault(target)
        if (resolved) {
          const ok = await launchCliClosedSessionOnHost(
            target,
            resolved.agent,
            resolved.command,
            resolved.cwd ?? target.cwd
          )
          if (ok) {
            onOpened?.()
            onAfterOpen()
          } else {
            onCancelled?.()
          }
          return
        }
        // Preserve the closed session entry when Vault cannot supply a resumeCommand (read error or not yet indexed — B5).
        const label =
          target.agent && isAiVaultAgent(target.agent)
            ? agentLabel(target.agent)
            : (target.agent ?? 'CLI')
        toast.error(
          translate(
            'auto.lib.launch.agent.in.new.tab.11cce5cc77',
            'Could not launch {{value0}} in a new terminal.',
            { value0: label }
          )
        )
        onCancelled?.()
      } catch {
        onCancelled?.()
      }
    })()
    return
  }

  void activateAiVaultStructuredSession({
    structuredSession: {
      workspaceId: target.workspaceId,
      sessionId: target.sessionId
    },
    ...(target.agent ? { agent: target.agent } : {}),
    executionHostId: target.hostId
  }).then(
    (opened) => {
      if (opened) {
        onOpened?.()
        onAfterOpen()
      } else {
        onCancelled?.()
      }
    },
    () => {
      onCancelled?.()
    }
  )
}
