// A bots.chatTree row's own state (live, read) from the host's status rows, and the rows that are not
// native chats: terminal-only automation runs.
import {
  isAgentTurnOutcome,
  type AgentTurnOutcome
} from '../../shared/agent-status/lifecycle/agent-turn-outcome'
import type { AgentSessionLastTurn } from '../../shared/agent-session/lifecycle/records/agent-session-last-turn'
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

/** Persisted settled verdict from a session record's `lastTurn`; used when no live status row exists. */
export function savedChatTurnVerdict(turn: AgentSessionLastTurn | undefined): {
  savedTurnVerdict?: AgentTurnOutcome
  savedTurnVerdictAt?: number
} {
  if (turn?.state !== 'settled' || !isAgentTurnOutcome(turn.outcome)) {
    return {}
  }
  return {
    savedTurnVerdict: turn.outcome,
    ...(Number.isFinite(turn.at) && turn.at > 0 ? { savedTurnVerdictAt: turn.at } : {})
  }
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

function validTimestamp(value: number | null | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

/** Earliest persisted completion/collection timestamp bounding a finalized run's own turn. */
function terminalRunSettledAt(run: AutomationRun): number | undefined {
  const snapshotAt = validTimestamp(run.outputSnapshot?.capturedAt)
  const usageAt = validTimestamp(run.usage?.collectedAt)
  if (snapshotAt !== undefined && usageAt !== undefined) {
    return Math.min(snapshotAt, usageAt)
  }
  return snapshotAt ?? usageAt
}

/** Latest run per terminal pane so a reused pane's live verdict only attributes to its current run. */
function latestTerminalRunIdByPaneKey(
  runs: readonly AutomationRun[],
  automationById: ReadonlyMap<string, Automation>
): Map<string, string> {
  const latest = new Map<string, { id: string; at: number; createdAt: number }>()
  for (const run of runs) {
    if (
      run.chatSessionId ||
      skippedBeforeLaunch(run) ||
      !run.terminalPaneKey ||
      !automationById.has(run.automationId)
    ) {
      continue
    }
    const at = getAutomationRunLastRunAt(run)
    const prev = latest.get(run.terminalPaneKey)
    if (
      !prev ||
      at > prev.at ||
      (at === prev.at &&
        (run.createdAt > prev.createdAt || (run.createdAt === prev.createdAt && run.id > prev.id)))
    ) {
      latest.set(run.terminalPaneKey, { id: run.id, at, createdAt: run.createdAt })
    }
  }
  return new Map([...latest].map(([paneKey, entry]) => [paneKey, entry.id]))
}

/** Automation runs with no chat of their own, each listed as a chat row like a run that has one. */
export function terminalRunChats(
  runs: readonly AutomationRun[],
  automationById: ReadonlyMap<string, Automation>,
  rowByPaneKey: ReadonlyMap<string, AgentStatusIpcPayload>
): BotChatFacts[] {
  const latestByPaneKey = latestTerminalRunIdByPaneKey(runs, automationById)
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
    const rawPaneVerdict =
      run.terminalPaneKey && latestByPaneKey.get(run.terminalPaneKey) === run.id
        ? chatTurnVerdict(paneRow)
        : undefined
    const rawPaneVerdictAt = chatTurnVerdictAt(paneRow, rawPaneVerdict)
    const runStartedAt = validTimestamp(run.startedAt)
    const runStartAt =
      runStartedAt !== undefined ? Math.min(lastActiveAt, runStartedAt) : lastActiveAt
    const runSettledAt = running ? undefined : terminalRunSettledAt(run)
    const paneTurnStartedAt = validTimestamp(paneRow?.turnStartedAt)
    const paneTurnEndedAt = validTimestamp(paneRow?.turnEndedAt)
    // Live pane verdicts belong to an active run after dispatch, or to a finalized run only when proved within its settled window.
    const paneBelongsToRun =
      rawPaneVerdict !== undefined &&
      rawPaneVerdict !== 'sessionBoundary' &&
      rawPaneVerdictAt !== undefined &&
      rawPaneVerdictAt >= lastActiveAt &&
      (paneTurnStartedAt === undefined || paneTurnStartedAt >= runStartAt) &&
      (running ||
        (runSettledAt !== undefined &&
          rawPaneVerdictAt <= runSettledAt &&
          (paneTurnStartedAt === undefined || paneTurnStartedAt <= runSettledAt) &&
          (paneTurnEndedAt === undefined || paneTurnEndedAt <= runSettledAt)))
    const currentPaneVerdict = paneBelongsToRun ? rawPaneVerdict : undefined
    const currentPaneVerdictAt = paneBelongsToRun ? rawPaneVerdictAt : undefined
    let turnVerdict: BotChatTurnVerdict | undefined
    let turnVerdictAt: number | undefined
    if (running) {
      if (currentPaneVerdict === 'failure' || currentPaneVerdict === 'interruption') {
        turnVerdict = currentPaneVerdict
        turnVerdictAt = currentPaneVerdictAt
      }
    } else if (dot === 'failed') {
      turnVerdict = run.error === AUTOMATION_RUN_CANCELLED_ERROR ? 'cancellation' : 'failure'
      const paneMatchesRun =
        turnVerdict === 'cancellation'
          ? currentPaneVerdict === 'cancellation'
          : currentPaneVerdict === 'failure' || currentPaneVerdict === 'interruption'
      turnVerdictAt = paneMatchesRun
        ? currentPaneVerdictAt
        : lastActiveAt > 0
          ? lastActiveAt
          : undefined
    } else if (currentPaneVerdict !== undefined) {
      // Weak `completed` history omits `turnVerdict`; only a live pane verdict for this run supplies one.
      turnVerdict = currentPaneVerdict
      turnVerdictAt = currentPaneVerdictAt
    }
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
