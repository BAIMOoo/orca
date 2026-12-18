import { randomUUID } from 'node:crypto'
import { USAGE_DASHBOARD_PROVIDERS } from '../../../shared/usage-dashboard/constants'
import type { AgentSessionStatusSummary } from '../../../shared/agent-session/agent-session-wire'
import type { UsageDashboardDirtyHint } from '../../usage/usage-store-host'
import type { UsageWorktreeHistory } from '../../usage/worktree-attribution/usage-worktree-history'
import { agentHookServer } from '../../agent-hooks/server/agent-hook-server'
import {
  getStructuredAgentSessionHost,
  onStructuredAgentSessionHostChanged
} from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'

export function subscribeUsageDashboardHints(
  worktrees: UsageWorktreeHistory,
  listener: (hint: UsageDashboardDirtyHint) => void
): () => void {
  const emit = (agent: string | undefined, reason: string) => {
    const provider = USAGE_DASHBOARD_PROVIDERS.find(
      (id) => id === (agent === 'opencode2' ? 'opencode' : agent)
    )
    if (provider) {
      listener({ provider, reason })
    }
  }
  const unsubscribeCatalog = worktrees.subscribeCatalogChanges(() => {
    for (const provider of USAGE_DASHBOARD_PROVIDERS) {
      listener({ provider, reason: 'catalog' })
    }
  })
  const unsubscribeHooks = agentHookServer.subscribeEnrichedStatus((event) => {
    if (
      event.connectionId ||
      event.isReplay ||
      event.restoredUnconfirmed ||
      event.structuredHost ||
      event.programStatusOnly ||
      event.identityOnly
    ) {
      return
    }
    if (event.endedByUser || event.turnEndedAt) {
      emit(event.payload.agentType, event.endedByUser ? 'session.ended' : 'turn.end')
    }
  })
  const sessions = new Map<
    string,
    Pick<AgentSessionStatusSummary, 'status' | 'hostExecutionOwned'>
  >()
  let unsubscribeStatus: (() => void) | undefined
  const followHost = () => {
    unsubscribeStatus?.()
    sessions.clear()
    unsubscribeStatus = getStructuredAgentSessionHost()?.subscribeStatus({
      id: `usage-dashboard-${randomUUID()}`,
      emit(event) {
        if (event.type === 'snapshot') {
          for (const session of event.sessions) {
            if (session.hostExecutionOwned) {
              sessions.set(session.sessionId, { status: session.status, hostExecutionOwned: true })
            }
          }
        } else if (event.type === 'status') {
          const session = event.session
          const prior = sessions.get(session.sessionId)
          if (prior?.hostExecutionOwned && !session.hostExecutionOwned) {
            emit(session.agent, 'session.ended')
          } else if (
            prior?.status !== 'idle' &&
            prior?.hostExecutionOwned &&
            session.status === 'idle'
          ) {
            emit(session.agent, 'turn.end')
          }
          if (session.hostExecutionOwned) {
            sessions.set(session.sessionId, {
              status: session.status,
              hostExecutionOwned: true
            })
          } else {
            sessions.delete(session.sessionId)
          }
        } else if (event.type === 'removed') {
          for (const id of event.sessionIds) {
            sessions.delete(id)
          }
        }
      }
    })
  }
  const unsubscribeHost = onStructuredAgentSessionHostChanged(followHost)
  followHost()
  return () => {
    unsubscribeHost()
    unsubscribeStatus?.()
    unsubscribeHooks()
    unsubscribeCatalog()
    sessions.clear()
  }
}
