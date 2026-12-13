import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import type { ParsedAgentStatusPayload } from '../../../shared/agent-status/contracts/agent-status-types'
import { agentMainAgentVerdict } from '../../../shared/agent-status/lifecycle/agent-main-agent-verdict'
import { mainAgentDoneAt } from '../../../shared/agent-status/lifecycle/main-agent-status'
import {
  describeTerminalExitCause,
  type TerminalExitCause
} from '../../../shared/terminal/pty/lifecycle/terminal-exit-cause'
import {
  automationRunFailure,
  type AutomationRunFailure
} from '../../../shared/automations/history/automation-run-failure-copy'
import {
  isTurnDoneSince,
  judgeIdleAgentTurn,
  type AgentTurnStatusRow
} from '../../runtime/agent-state-rules/agent-turn-idle-verdict'

type AutomationRunStatusRow = AgentTurnStatusRow &
  Partial<
    Pick<
      ParsedAgentStatusPayload,
      'mainAgent' | 'lastAssistantMessage' | 'lastAssistantMessageIsToolOutput'
    >
  >

export type AutomationRunAgentEvidence = {
  getAgentStatusRowsForPane(paneKey: string): readonly AutomationRunStatusRow[]
  /** The lead's full final reply for that finished turn; rows carry only a capped preview. */
  getAcceptedReply(paneKey: string, leadTurnKey: number): string | undefined
  /** Calls back synchronously on every status row change, including the clear when an agent exits. */
  subscribeStatusChanges(listener: (paneKey: string) => void): () => void
  /** Executable aliases used to distinguish a launch refusal from ordinary output. */
  agentCommandsForRun(run: AutomationRun): readonly string[]
}

type FailedRunVerdict = { kind: 'failed' } & AutomationRunFailure

export type IdleRunVerdict =
  | { kind: 'completed' }
  | FailedRunVerdict
  /** An idle shell that may not have started the agent yet. */
  | { kind: 'wait' }

function reportedRunFailure(
  rows: readonly AutomationRunStatusRow[],
  sentAt: number
): FailedRunVerdict | null {
  let endedEarly: FailedRunVerdict | null = null
  for (const row of rows) {
    const endedAt = row.mainAgent?.outcome ? mainAgentDoneAt(row) : row.stateStartedAt
    if (
      row.providerSessionOnly ||
      row.sessionBoundary ||
      endedAt === undefined ||
      endedAt < sentAt
    ) {
      continue
    }
    const outcome = agentMainAgentVerdict(row)
    if (outcome === 'failure') {
      return {
        kind: 'failed',
        error: row.mainAgent?.failure?.message || 'The agent reported a failure during this run.'
      }
    }
    if (outcome === 'interruption' || outcome === 'cancellation') {
      endedEarly ??= {
        kind: 'failed',
        ...automationRunFailure(
          row.mainAgent?.outcome === 'cancellation' ? 'runCancelled' : 'agentInterrupted'
        )
      }
    } else if (outcome === 'superseded') {
      endedEarly ??= { kind: 'failed', error: 'The agent turn was superseded during this run.' }
    }
  }
  return endedEarly
}

export function judgeIdleRun(
  judged: JudgedRun,
  tail: readonly string[],
  runStartedAt: number,
  now: number
): IdleRunVerdict {
  const { evidence, run } = judged
  const rows = run.terminalPaneKey ? evidence.getAgentStatusRowsForPane(run.terminalPaneKey) : []
  const sentAt = run.dispatchedAt ?? runStartedAt
  const failure = reportedRunFailure(rows, sentAt) ?? judged.turn()?.failure
  if (failure) {
    return failure
  }
  const verdict = judgeIdleAgentTurn(
    {
      rows,
      sentAt,
      tail,
      readAgentCommands: () => evidence.agentCommandsForRun(run)
    },
    now
  )
  if (verdict.kind === 'failed') {
    return {
      kind: 'failed',
      error: `Automation agent did not start; this host could not run its command (${verdict.missingCommandLine}).`
    }
  }
  return verdict.kind === 'completed' ? { kind: 'completed' } : verdict
}

/** The run's verdict once the agent reported its turn done at least `heldForMs` ago and no row of its pane says otherwise; null until then. Decided from one read of the rows, so a row cleared afterwards cannot change it. */
export function judgeHeldRunTurn(
  evidence: AutomationRunAgentEvidence,
  run: AutomationRun,
  runStartedAt: number,
  now: number,
  heldForMs: number
): Exclude<IdleRunVerdict, { kind: 'wait' }> | null {
  const sentAt = run.dispatchedAt ?? runStartedAt
  const rows = (
    run.terminalPaneKey ? evidence.getAgentStatusRowsForPane(run.terminalPaneKey) : []
  ).filter((row) => !row.providerSessionOnly)
  const done = rows.filter((row) => isTurnDoneSince(row, sentAt))
  if (
    !rows.every((row) => row.state === 'done') ||
    !done.some((row) => now - row.stateStartedAt >= heldForMs)
  ) {
    return null
  }
  return reportedRunFailure(rows, sentAt) ?? { kind: 'completed' }
}

export type RunAgentReply = { text: string; truncated: boolean }

/** This run's latest finished turn: any failure and what the agent answered. */
export type RunAgentTurn = { failure: FailedRunVerdict | null; reply: RunAgentReply | null }

/** A run watched with its agent's status evidence; `turn` is its latest captured finished turn. */
export type JudgedRun = {
  evidence: AutomationRunAgentEvidence
  run: AutomationRun
  turn: () => RunAgentTurn | null
}

/** The run's latest finished turn. Its reply is the full accepted one, else the status preview,
 *  which the status cap may have cut by an amount its length cannot show. */
export function runAgentTurn(
  evidence: AutomationRunAgentEvidence,
  run: AutomationRun,
  runStartedAt: number
): RunAgentTurn | null {
  const paneKey = run.terminalPaneKey
  if (!paneKey) {
    return null
  }
  const sentAt = run.dispatchedAt ?? runStartedAt
  const rows = evidence.getAgentStatusRowsForPane(paneKey)
  const failure = reportedRunFailure(rows, sentAt)
  const row = rows
    .filter((entry) => isTurnDoneSince(entry, sentAt))
    .toSorted((left, right) => right.stateStartedAt - left.stateStartedAt)[0]
  if (!row) {
    return failure ? { failure, reply: null } : null
  }
  const leadTurnKey = mainAgentDoneAt(row)
  const accepted =
    leadTurnKey === undefined ? undefined : evidence.getAcceptedReply(paneKey, leadTurnKey)
  if (accepted?.trim()) {
    return { failure, reply: { text: accepted, truncated: false } }
  }
  // Tool stdout is not the agent's answer.
  const preview = row.lastAssistantMessageIsToolOutput ? undefined : row.lastAssistantMessage
  return { failure, reply: preview?.trim() ? { text: preview, truncated: true } : null }
}

/** Holds this run's latest finished turn as its status changes, so the clear when the agent exits
 *  cannot erase it before the run settles. */
export function captureRunAgentTurn(
  evidence: AutomationRunAgentEvidence,
  run: AutomationRun,
  runStartedAt: number
): JudgedRun & { stop: () => void } {
  let latest = runAgentTurn(evidence, run, runStartedAt)
  const turn = (): RunAgentTurn | null => {
    const current = runAgentTurn(evidence, run, runStartedAt)
    if (current) {
      // A combined done without a verdict can follow a failed lead while children drain.
      latest = { ...current, failure: current.failure ?? latest?.failure ?? null }
    }
    return latest
  }
  const stop = evidence.subscribeStatusChanges((paneKey) => {
    if (paneKey === run.terminalPaneKey) {
      turn()
    }
  })
  return { evidence, run, turn, stop }
}

/** A proven agent exit's verdict respects the observed turn even after its row clears. */
export function judgeRunExit(
  exit: TerminalExitCause,
  judged: JudgedRun | null
): Exclude<IdleRunVerdict, { kind: 'wait' }> {
  const failure = judged?.turn()?.failure
  if (failure) {
    return failure
  }
  return exit.kind === 'exited' && exit.exitCode === 0
    ? { kind: 'completed' }
    : { kind: 'failed', error: `${describeTerminalExitCause(exit)}.` }
}
