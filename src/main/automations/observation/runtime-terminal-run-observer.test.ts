import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentMainAgentStatus } from '../../../shared/agent-status/lifecycle/main-agent-status'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import { buildPtyTerminalWaitExitError } from '../../runtime/terminal/wait/terminal-wait-results'
import { createRuntimeAutomationRunTerminalObserver } from './runtime-terminal-run-observer'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(100_000)
})

afterEach(() => {
  vi.useRealTimers()
})

function observeTurn(
  settleBy: 'idle' | 'held done' | 'clean exit',
  lead: Omit<AgentMainAgentStatus, 'stateStartedAt'>
) {
  const endedAt = 60_000
  const dispatchedAt = endedAt - 1_000
  const run: AutomationRun = {
    id: 'run-1',
    automationId: 'auto-1',
    title: 'Nightly',
    scheduledFor: dispatchedAt,
    status: 'dispatched',
    trigger: 'manual',
    workspaceId: 'ws-1',
    sessionKind: 'terminal',
    chatSessionId: null,
    terminalSessionId: 'tab-1',
    terminalPaneKey: 'tab-1:1',
    terminalPtyId: 'pty-1',
    outputSnapshot: null,
    precheckResult: null,
    usage: null,
    error: null,
    startedAt: dispatchedAt,
    dispatchedAt,
    createdAt: dispatchedAt
  }
  const rows = [
    {
      state: 'done' as const,
      stateStartedAt: endedAt,
      mainAgent: { ...lead, stateStartedAt: endedAt }
    }
  ]
  const observer = createRuntimeAutomationRunTerminalObserver(
    {
      getTerminalHandleForPaneKey: () => 'term-1',
      canOpenRunTerminals: () => true,
      readTerminal: async () => ({ tail: ['$'] }),
      waitForTerminal: async () => {
        if (settleBy === 'held done') {
          throw new Error('timeout')
        }
        if (settleBy === 'clean exit') {
          rows.length = 0
          throw buildPtyTerminalWaitExitError({
            connected: false,
            lastExitCode: 0,
            lastExitCause: { kind: 'exited', exitCode: 0 }
          })
        }
        return { satisfied: true }
      }
    },
    {
      getAgentStatusRowsForPane: () => rows,
      getAcceptedReply: () => undefined,
      subscribeStatusChanges: () => () => {},
      agentCommandsForRun: () => []
    }
  )
  return observer.observeCompletion('term-1', { run, signal: new AbortController().signal })
}

it.each(['idle', 'held done', 'clean exit'] as const)(
  'keeps a reported lead failure when a terminal run settles by %s',
  async (settleBy) => {
    const result = await observeTurn(settleBy, {
      state: 'done',
      outcome: 'failure',
      failure: { error: 'rate_limit', message: 'Provider quota exhausted' }
    })
    expect(result).toMatchObject({ status: 'dispatch_failed', error: 'Provider quota exhausted' })
  }
)

it.each([
  ['cancellation', 'runCancelled'],
  ['interruption', 'agentInterrupted']
] as const)('records an explicit %s with error code %s', async (outcome, errorCode) => {
  const result = await observeTurn('idle', { state: 'done', outcome })
  expect(result).toMatchObject({ status: 'dispatch_failed', errorCode })
})
