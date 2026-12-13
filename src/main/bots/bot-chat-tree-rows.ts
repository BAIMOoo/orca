// A bots.chatTree row's own state (live, read) from the host's status rows, and the rows that are not
// native chats: terminal-only automation runs.
import type { AgentListVerdict } from '../../shared/agent-status/presentation/agent-list-status'
import type { AgentStatusIpcPayload } from '../../shared/agent-status/contracts/agent-status-ipc-payload'
import {
  agentMainAgentVerdict,
  agentTurnEndedUncleanly
} from '../../shared/agent-status/lifecycle/agent-main-agent-verdict'
import {
  AUTOMATION_RUN_CANCELLED_ERROR,
  getAutomationRunLastRunAt,
  type AutomationRun
} from '../../shared/automations/history/automation-run'
import { getToneForAutomationRunStatus } from '../../shared/automation-last-run'
import type { Automation } from '../../shared/automations/automation-definition'
import { automationRunDot } from '../../shared/bots/bot-activity-model'
import type { BotChatTurnVerdict } from '../../shared/bots/bot-chat-tree'
import type { BotChatFacts } from '../../shared/bots/bot-chat-tree-model'

export function chatLive(row: AgentStatusIpcPayload | undefined): BotChatFacts['live'] {
  if (row?.state === 'blocked' || row?.state === 'waiting') {
    return 'needs-you'
  }
  return row?.state === 'working' ? 'replying' : 'idle'
}

/** Main-agent terminal verdict; faults outrank live children, other verdicts require combined done. */
export function chatTurnVerdict(
  row: AgentStatusIpcPayload | undefined
): BotChatTurnVerdict | undefined {
  if (!row) {
    return undefined
  }
  if (row.state === 'done' && row.sessionBoundary === true) {
    return 'sessionBoundary'
  }
  const verdict = agentMainAgentVerdict(row)
  if (verdict === 'failure' || verdict === 'interruption') {
    return verdict
  }
  return row.state === 'done' && verdict !== null ? verdict : undefined
}

export function chatTurnVerdictAt(
  row: AgentStatusIpcPayload | undefined,
  verdict: BotChatTurnVerdict | undefined
): number | undefined {
  if (!row || !verdict) {
    return undefined
  }
  const at =
    row.mainAgent?.state === 'done' && row.mainAgent.stateStartedAt > 0
      ? row.mainAgent.stateStartedAt
      : (row.turnEndedAt ?? row.stateStartedAt)
  return typeof at === 'number' && Number.isFinite(at) && at > 0 ? at : undefined
}

/** Completion timestamp for `turnDone`; excludes boundaries and unclean endings (failure/interruption/cancellation/superseded/unconfirmed). */
export function chatTurnDoneAt(row: AgentStatusIpcPayload | undefined): number | undefined {
  if (
    !row ||
    row.state !== 'done' ||
    row.sessionBoundary === true ||
    agentTurnEndedUncleanly(row)
  ) {
    return undefined
  }
  return typeof row.stateStartedAt === 'number' &&
    Number.isFinite(row.stateStartedAt) &&
    row.stateStartedAt > 0
    ? row.stateStartedAt
    : undefined
}

/** Unread as the desktop window's Agents list says; a host without a window says nothing. */
export function chatReadUnread(verdict: AgentListVerdict | undefined): boolean {
  return verdict?.unread === true
}

/** Automation runs with no chat of their own, each listed as a chat row like a run that has one. */
export function terminalRunChats(
  runs: readonly AutomationRun[],
  automationById: ReadonlyMap<string, Automation>,
  rowByPaneKey: ReadonlyMap<string, AgentStatusIpcPayload>
): BotChatFacts[] {
  return runs.flatMap((run): BotChatFacts[] => {
    const automation = automationById.get(run.automationId)
    if (run.chatSessionId || skippedBeforeLaunch(run) || !automation) {
      return []
    }
    const dot = automationRunDot(run.status)
    const running = dot === 'working'
    const paneRow = run.terminalPaneKey ? rowByPaneKey.get(run.terminalPaneKey) : undefined
    const pane = chatLive(paneRow)
    const lastActiveAt = getAutomationRunLastRunAt(run)
    const turnVerdict: BotChatTurnVerdict | undefined = running
      ? undefined
      : dot === 'failed'
        ? run.error === AUTOMATION_RUN_CANCELLED_ERROR
          ? 'cancellation'
          : 'failure'
        : dot === 'done'
          ? 'success'
          : chatTurnVerdict(paneRow)
    const turnVerdictAt =
      turnVerdict !== undefined
        ? lastActiveAt > 0
          ? lastActiveAt
          : chatTurnVerdictAt(paneRow, turnVerdict)
        : undefined
    return [
      {
        chatId: terminalRunChatId(run.id),
        title: automation.name,
        origin: 'automation',
        live: running ? (pane === 'needs-you' ? 'needs-you' : 'replying') : 'idle',
        lastActiveAt,
        unread: false,
        ...(turnVerdict ? { turnVerdict } : {}),
        ...(turnVerdictAt !== undefined ? { turnVerdictAt } : {}),
        closed: false,
        tab: false,
        run: {
          automationId: automation.id,
          runId: run.id,
          ...(run.workspaceId ? { worktreeId: run.workspaceId } : {}),
          ...(run.terminalPaneKey ? { paneKey: run.terminalPaneKey } : {})
        }
      }
    ]
  })
}

/** A skip that never opened a terminal or chat (a failed precheck, say) has nothing to show as a chat. */
function skippedBeforeLaunch(run: AutomationRun): boolean {
  return (
    run.launchedAt === undefined &&
    !run.terminalPaneKey &&
    !run.terminalSessionId &&
    getToneForAutomationRunStatus(run.status) === 'skipped'
  )
}

export function terminalRunChatId(runId: string): string {
  return `run:${runId}`
}
