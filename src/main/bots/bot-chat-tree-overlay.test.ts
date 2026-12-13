import { describe, expect, it } from 'vitest'
import { chatPaneKey } from '../../shared/agent-session/view/structured-agent-session-projection'
import type { AgentStatusIpcPayload } from '../../shared/agent-status/contracts/agent-status-ipc-payload'
import type { AgentListVerdict } from '../../shared/agent-status/presentation/agent-list-status'
import type { Automation } from '../../shared/automations/automation-definition'
import {
  AUTOMATION_RUN_CANCELLED_ERROR,
  type AutomationRun
} from '../../shared/automations/history/automation-run'
import { resolveBotChatClientUnread } from '../../shared/bots/bot-chat-client-unread'
import { buildBotChatTree } from '../../shared/bots/bot-chat-tree-model'
import { BotChatTreeReadSchema } from '../../shared/bots/bot-chat-tree-schema'
import { makeTestBot } from './bot.test-fixture'
import type { BotChatBaseChat, BotChatInputs } from './bot-chat-tree-base'
import { overlayBotChats } from './bot-chat-tree-overlay'
import { botChatTreeForViewer } from './bot-chat-tree-viewer'

const bot = makeTestBot({ id: 'bot-1' })

function baseInputs(overrides: Partial<BotChatInputs> = {}): BotChatInputs {
  return {
    bot,
    workspaceId: 'folder:bot-1',
    links: [],
    automationById: new Map(),
    runs: [],
    ...overrides
  }
}

function baseChat(chatId: string, overrides: Partial<BotChatBaseChat> = {}): BotChatBaseChat {
  return {
    chatId,
    home: false,
    title: chatId,
    origin: 'side',
    lastActiveAt: 1_000,
    paneKey: `chat:${chatId}`,
    closed: false,
    empty: false,
    ...overrides
  }
}

function statusRow(
  paneKey: string,
  overrides: Partial<AgentStatusIpcPayload> = {}
): AgentStatusIpcPayload {
  return {
    paneKey,
    state: 'done',
    prompt: 'run task',
    connectionId: null,
    receivedAt: 2_000,
    stateStartedAt: 2_000,
    ...overrides
  }
}

function makeAutomation(id: string, name: string): Automation {
  return {
    id,
    name,
    prompt: 'check',
    precheck: null,
    agentId: 'claude',
    projectId: 'repo-1',
    executionTargetType: 'local',
    executionTargetId: 'local',
    schedulerOwner: 'local_host_service',
    workspaceMode: 'new_per_run',
    workspaceId: 'folder:bot-1',
    baseBranch: null,
    reuseSession: false,
    timezone: 'UTC',
    rrule: 'FREQ=HOURLY',
    dtstart: 1,
    enabled: true,
    nextRunAt: 2,
    missedRunPolicy: 'run_once_within_grace',
    missedRunGraceMinutes: 720,
    createdAt: 1,
    updatedAt: 1
  }
}

function makeRun(overrides: Partial<AutomationRun>): AutomationRun {
  return {
    id: 'run-1',
    automationId: 'auto-1',
    title: 'Nightly',
    scheduledFor: 100,
    status: 'completed',
    trigger: 'scheduled',
    workspaceId: null,
    sessionKind: 'terminal',
    chatSessionId: null,
    terminalSessionId: 'term-1',
    terminalPaneKey: 'tab:leaf',
    terminalPtyId: null,
    outputSnapshot: null,
    precheckResult: null,
    usage: null,
    error: null,
    startedAt: 100,
    dispatchedAt: 2_500,
    createdAt: 100,
    ...overrides
  }
}

function unreadVerdict(status: 'done' | 'failed' = 'done'): AgentListVerdict {
  return {
    listed: true,
    status,
    unread: true,
    clearable: true,
    sortAt: 2_000,
    title: ''
  }
}

describe('overlayBotChats main-agent turnVerdict and turnDone gating', () => {
  it('withholds turnDone for all unclean endings, preserves unread for real faults (B4), and suppresses unread for cancellation/superseded/unconfirmed/boundary', () => {
    const cases: {
      chatId: string
      row: Partial<AgentStatusIpcPayload>
      expectedVerdict: string
      expectedLive: 'idle' | 'replying' | 'needs-you'
      expectedUnread: boolean
    }[] = [
      {
        chatId: 'failed',
        row: {
          state: 'done',
          mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: 2_100 }
        },
        expectedVerdict: 'failure',
        expectedLive: 'idle',
        expectedUnread: true
      },
      {
        chatId: 'failed-with-children',
        row: {
          state: 'working',
          mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: 2_150 }
        },
        expectedVerdict: 'failure',
        expectedLive: 'replying',
        expectedUnread: true
      },
      {
        chatId: 'interrupted-host',
        row: {
          state: 'done',
          mainAgent: { state: 'done', outcome: 'interruption', stateStartedAt: 2_200 }
        },
        expectedVerdict: 'interruption',
        expectedLive: 'idle',
        expectedUnread: true
      },
      {
        chatId: 'cancelled',
        row: {
          state: 'done',
          interrupted: true,
          mainAgent: { state: 'done', outcome: 'cancellation', stateStartedAt: 2_300 }
        },
        expectedVerdict: 'cancellation',
        expectedLive: 'idle',
        expectedUnread: false
      },
      {
        chatId: 'legacy-interrupted',
        row: {
          state: 'done',
          interrupted: true,
          stateStartedAt: 2_350
        },
        expectedVerdict: 'cancellation',
        expectedLive: 'idle',
        expectedUnread: false
      },
      {
        chatId: 'superseded',
        row: {
          state: 'done',
          mainAgent: { state: 'done', outcome: 'superseded', stateStartedAt: 2_400 }
        },
        expectedVerdict: 'superseded',
        expectedLive: 'idle',
        expectedUnread: false
      },
      {
        chatId: 'unconfirmed',
        row: {
          state: 'done',
          mainAgent: { state: 'done', outcome: 'unconfirmed', stateStartedAt: 2_450 }
        },
        expectedVerdict: 'unconfirmed',
        expectedLive: 'idle',
        expectedUnread: false
      },
      {
        chatId: 'boundary',
        row: {
          state: 'done',
          sessionBoundary: true,
          stateStartedAt: 2_500
        },
        expectedVerdict: 'sessionBoundary',
        expectedLive: 'idle',
        expectedUnread: false
      }
    ]

    const chats = cases.map(({ chatId }) => baseChat(chatId))
    const rowByPaneKey = new Map(
      cases.map(({ chatId, row }) => [`chat:${chatId}`, statusRow(`chat:${chatId}`, row)])
    )
    const readVerdicts: Record<string, AgentListVerdict> = Object.fromEntries(
      cases.map(({ chatId }) => [
        `chat:${chatId}`,
        unreadVerdict(
          chatId === 'failed' || chatId === 'failed-with-children' || chatId === 'interrupted-host'
            ? 'failed'
            : 'done'
        )
      ])
    )

    const overlaid = overlayBotChats(chats, baseInputs(), {
      rowByPaneKey,
      readVerdicts,
      tabTitles: new Map(),
      tabbed: new Set(),
      unseen: new Set()
    })

    for (const testCase of cases) {
      const result = overlaid.find((entry) => entry.chatId === testCase.chatId)
      expect(result?.live).toBe(testCase.expectedLive)
      expect(result?.turnVerdict).toBe(testCase.expectedVerdict)
      expect(result?.turnVerdictAt).toBeGreaterThan(0)
      expect(result?.turnDone).toBeUndefined()
      expect(result?.unread).toBe(testCase.expectedUnread)
    }

    // Wire JSON + mobile Zod schema round-trip retains failure verdict, timestamp, and unread without turnDone.
    const hostTree = buildBotChatTree({ chats: overlaid, placed: [], workers: new Map() })
    const wire = botChatTreeForViewer(hostTree, { bot, person: 'owner' }, { page: false })
    const parsed = BotChatTreeReadSchema.parse(JSON.parse(JSON.stringify(wire)))
    const parsedFailed = parsed.chats.find((entry) => entry.chatId === 'failed')
    expect(parsedFailed).toMatchObject({
      turnVerdict: 'failure',
      turnVerdictAt: 2_100,
      unread: true
    })
    expect(parsedFailed?.turnDone).toBeUndefined()

    // Team Share viewer path: botChatTreeForViewer strips owner unread/tab, and client unread stays true for real faults until ack without turnDone (B4).
    const viewerWire = botChatTreeForViewer(
      hostTree,
      { bot, person: { accountId: 'acct-teammate' } },
      { page: false }
    )
    const viewerFailed = viewerWire.chats.find((entry) => entry.chatId === 'failed')!
    expect(viewerFailed.unread).toBe(false)
    expect(viewerFailed.turnDone).toBeUndefined()
    expect(resolveBotChatClientUnread(viewerFailed, new Map())).toBe(true)
    expect(
      resolveBotChatClientUnread(viewerFailed, new Map([[chatPaneKey('failed'), 2_100]]))
    ).toBe(false)
    const viewerCancelled = viewerWire.chats.find((entry) => entry.chatId === 'cancelled')!
    expect(resolveBotChatClientUnread(viewerCancelled, new Map())).toBe(false)
  })

  it('emits turnDone and preserves unread for explicit success and legacy verdict-less done rows', () => {
    const chats = [baseChat('succeeded'), baseChat('legacy-done')]
    const rowByPaneKey = new Map<string, AgentStatusIpcPayload>([
      [
        'chat:succeeded',
        statusRow('chat:succeeded', {
          state: 'done',
          stateStartedAt: 3_000,
          mainAgent: { state: 'done', outcome: 'success', stateStartedAt: 3_000 }
        })
      ],
      [
        'chat:legacy-done',
        statusRow('chat:legacy-done', {
          state: 'done',
          stateStartedAt: 3_100
        })
      ]
    ])

    const overlaid = overlayBotChats(chats, baseInputs(), {
      rowByPaneKey,
      readVerdicts: {
        'chat:succeeded': unreadVerdict(),
        'chat:legacy-done': unreadVerdict()
      },
      tabTitles: new Map(),
      tabbed: new Set(),
      unseen: new Set()
    })

    expect(overlaid.find((entry) => entry.chatId === 'succeeded')).toMatchObject({
      live: 'idle',
      turnVerdict: 'success',
      turnVerdictAt: 3_000,
      turnDone: { paneKey: 'chat:succeeded', at: 3_000 },
      unread: true
    })
    const legacy = overlaid.find((entry) => entry.chatId === 'legacy-done')
    expect(legacy).toMatchObject({
      live: 'idle',
      turnDone: { paneKey: 'chat:legacy-done', at: 3_100 },
      unread: true
    })
    expect(legacy?.turnVerdict).toBeUndefined()
  })

  it('falls back to persisted savedTurnVerdict when a closed or restarted chat has no live status row, and lets live status override it (B5)', () => {
    const chats = [
      baseChat('closed-failed', { savedTurnVerdict: 'failure', savedTurnVerdictAt: 2_100 }),
      baseChat('retrying-after-failure', { savedTurnVerdict: 'failure', savedTurnVerdictAt: 2_100 })
    ]
    const rowByPaneKey = new Map<string, AgentStatusIpcPayload>([
      [
        'chat:retrying-after-failure',
        statusRow('chat:retrying-after-failure', {
          state: 'working',
          mainAgent: { state: 'working', stateStartedAt: 3_000 }
        })
      ]
    ])
    const overlaid = overlayBotChats(chats, baseInputs(), {
      rowByPaneKey,
      readVerdicts: undefined,
      tabTitles: new Map(),
      tabbed: new Set(),
      unseen: new Set()
    })

    const closedFailed = overlaid.find((entry) => entry.chatId === 'closed-failed')
    expect(closedFailed).toMatchObject({
      live: 'idle',
      turnVerdict: 'failure',
      turnVerdictAt: 2_100,
      unread: false
    })
    expect(closedFailed?.turnDone).toBeUndefined()

    const retrying = overlaid.find((entry) => entry.chatId === 'retrying-after-failure')
    expect(retrying?.live).toBe('replying')
    expect(retrying?.turnVerdict).toBeUndefined()
    expect(retrying?.turnVerdictAt).toBeUndefined()
  })

  it('omits turnVerdict for weak completed terminal runs and prefers current-turn live pane main-agent failure with its real timestamp (B6)', () => {
    const auto = makeAutomation('auto-1', 'Nightly')
    const rowByPaneKey = new Map<string, AgentStatusIpcPayload>([
      [
        'tab:failed-turn',
        statusRow('tab:failed-turn', {
          state: 'done',
          stateStartedAt: 4_900,
          mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: 4_900 }
        })
      ],
      [
        'tab:stale-fail',
        statusRow('tab:stale-fail', {
          state: 'done',
          stateStartedAt: 4_100,
          mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: 4_100 }
        })
      ],
      [
        'tab:reused',
        statusRow('tab:reused', {
          state: 'done',
          stateStartedAt: 5_500,
          mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: 5_500 }
        })
      ],
      [
        'tab:dispatch-fail-live',
        statusRow('tab:dispatch-fail-live', {
          state: 'done',
          stateStartedAt: 4_350,
          mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: 4_350 }
        })
      ]
    ])
    const overlaid = overlayBotChats(
      [],
      baseInputs({
        automationById: new Map([[auto.id, auto]]),
        runs: [
          makeRun({
            id: 'run-fail',
            status: 'dispatch_failed',
            terminalPaneKey: 'tab:no-row',
            dispatchedAt: 4_000
          }),
          makeRun({
            id: 'run-fail-live',
            status: 'dispatch_failed',
            terminalPaneKey: 'tab:dispatch-fail-live',
            dispatchedAt: 4_000,
            outputSnapshot: {
              format: 'plain_text',
              content: 'failed',
              capturedAt: 4_400,
              truncated: false
            }
          }),
          makeRun({
            id: 'run-cancel',
            status: 'dispatch_failed',
            error: AUTOMATION_RUN_CANCELLED_ERROR,
            terminalPaneKey: 'tab:no-row',
            dispatchedAt: 4_200
          }),
          makeRun({
            id: 'run-weak-completed',
            status: 'completed',
            terminalPaneKey: 'tab:no-row',
            dispatchedAt: 4_500
          }),
          makeRun({
            id: 'run-completed-but-main-failed',
            status: 'completed',
            terminalPaneKey: 'tab:failed-turn',
            dispatchedAt: 4_500,
            outputSnapshot: {
              format: 'plain_text',
              content: 'provider error',
              capturedAt: 5_000,
              truncated: false
            }
          }),
          makeRun({
            id: 'run-completed-with-older-pane-fail',
            status: 'completed',
            terminalPaneKey: 'tab:stale-fail',
            dispatchedAt: 4_500,
            outputSnapshot: {
              format: 'plain_text',
              content: 'done',
              capturedAt: 4_600,
              truncated: false
            }
          }),
          makeRun({
            id: 'run-reused-older',
            status: 'completed',
            terminalPaneKey: 'tab:reused',
            dispatchedAt: 1_000,
            createdAt: 1_000,
            outputSnapshot: {
              format: 'plain_text',
              content: 'older',
              capturedAt: 1_500,
              truncated: false
            }
          }),
          makeRun({
            id: 'run-reused-latest',
            status: 'completed',
            terminalPaneKey: 'tab:reused',
            dispatchedAt: 5_000,
            createdAt: 5_000,
            outputSnapshot: {
              format: 'plain_text',
              content: 'latest failed',
              capturedAt: 5_600,
              truncated: false
            }
          })
        ]
      }),
      {
        rowByPaneKey,
        readVerdicts: undefined,
        tabTitles: new Map(),
        tabbed: new Set(),
        unseen: new Set()
      }
    )

    expect(overlaid.find((entry) => entry.chatId === 'run:run-fail')).toMatchObject({
      live: 'idle',
      turnVerdict: 'failure',
      turnVerdictAt: 4_000,
      unread: false
    })
    expect(overlaid.find((entry) => entry.chatId === 'run:run-fail')?.turnDone).toBeUndefined()

    expect(overlaid.find((entry) => entry.chatId === 'run:run-fail-live')).toMatchObject({
      turnVerdict: 'failure',
      turnVerdictAt: 4_350
    })

    expect(overlaid.find((entry) => entry.chatId === 'run:run-cancel')).toMatchObject({
      live: 'idle',
      turnVerdict: 'cancellation',
      turnVerdictAt: 4_200,
      unread: false
    })

    // Weak completed automation history must not fabricate 'success' or stamp dispatchedAt as turnVerdictAt.
    const weakCompleted = overlaid.find((entry) => entry.chatId === 'run:run-weak-completed')
    expect(weakCompleted?.live).toBe('idle')
    expect(weakCompleted?.turnVerdict).toBeUndefined()
    expect(weakCompleted?.turnVerdictAt).toBeUndefined()

    // Live pane main-agent failure from this turn wins over weak completed and carries real failure time.
    expect(
      overlaid.find((entry) => entry.chatId === 'run:run-completed-but-main-failed')
    ).toMatchObject({
      live: 'idle',
      turnVerdict: 'failure',
      turnVerdictAt: 4_900,
      unread: false
    })

    // Pane failure older than this run's dispatch must not be attributed to it.
    const stalePaneRun = overlaid.find(
      (entry) => entry.chatId === 'run:run-completed-with-older-pane-fail'
    )
    expect(stalePaneRun?.turnVerdict).toBeUndefined()
    expect(stalePaneRun?.turnVerdictAt).toBeUndefined()

    // On a reused pane, only the latest run receives the current pane failure verdict.
    expect(
      overlaid.find((entry) => entry.chatId === 'run:run-reused-older')?.turnVerdict
    ).toBeUndefined()
    expect(overlaid.find((entry) => entry.chatId === 'run:run-reused-latest')).toMatchObject({
      turnVerdict: 'failure',
      turnVerdictAt: 5_500
    })
  })

  it('never attributes a later manual turn failure on a retained terminal to a finished automation run (B6)', () => {
    const auto = makeAutomation('auto-1', 'Nightly')
    const t0 = 1_700_000_000_000
    const completedAt = t0 + 1_000
    const manualTurnStartedAt = t0 + 10 * 60_000
    const manualFailureAt = t0 + 11 * 60_000

    const settledRun = makeRun({
      id: 'run-settled-manual-after',
      status: 'completed',
      terminalPaneKey: 'tab:retained',
      startedAt: t0,
      dispatchedAt: t0,
      outputSnapshot: {
        format: 'plain_text',
        content: 'automation succeeded',
        capturedAt: completedAt,
        truncated: false
      }
    })
    const weakSettledRun = makeRun({
      id: 'run-weak-manual-after',
      status: 'completed',
      terminalPaneKey: 'tab:retained-weak',
      startedAt: t0,
      dispatchedAt: t0,
      outputSnapshot: null
    })

    // Before manual turn: settled run with same-turn pane status keeps its turn verdict.
    const sameTurnRow = statusRow('tab:retained', {
      state: 'done',
      turnStartedAt: t0,
      stateStartedAt: completedAt,
      turnEndedAt: completedAt,
      mainAgent: { state: 'done', outcome: 'success', stateStartedAt: completedAt }
    })
    const beforeManual = overlayBotChats(
      [],
      baseInputs({
        automationById: new Map([[auto.id, auto]]),
        runs: [settledRun]
      }),
      {
        rowByPaneKey: new Map([['tab:retained', sameTurnRow]]),
        readVerdicts: undefined,
        tabTitles: new Map(),
        tabbed: new Set(),
        unseen: new Set()
      }
    )
    expect(
      beforeManual.find((entry) => entry.chatId === 'run:run-settled-manual-after')
    ).toMatchObject({
      turnVerdict: 'success',
      turnVerdictAt: completedAt
    })

    // At T0+11m: user runs a manual turn on the retained terminal and it fails.
    const manualFailRow = (paneKey: string) =>
      statusRow(paneKey, {
        state: 'done',
        turnStartedAt: manualTurnStartedAt,
        stateStartedAt: manualFailureAt,
        turnEndedAt: manualFailureAt,
        mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: manualFailureAt }
      })
    const afterManual = overlayBotChats(
      [],
      baseInputs({
        automationById: new Map([[auto.id, auto]]),
        runs: [settledRun, weakSettledRun]
      }),
      {
        rowByPaneKey: new Map([
          ['tab:retained', manualFailRow('tab:retained')],
          ['tab:retained-weak', manualFailRow('tab:retained-weak')]
        ]),
        readVerdicts: undefined,
        tabTitles: new Map(),
        tabbed: new Set(),
        unseen: new Set()
      }
    )

    const settledAfterManual = afterManual.find(
      (entry) => entry.chatId === 'run:run-settled-manual-after'
    )
    expect(settledAfterManual?.turnVerdict).toBeUndefined()
    expect(settledAfterManual?.turnVerdictAt).toBeUndefined()

    const weakAfterManual = afterManual.find(
      (entry) => entry.chatId === 'run:run-weak-manual-after'
    )
    expect(weakAfterManual?.turnVerdict).toBeUndefined()
    expect(weakAfterManual?.turnVerdictAt).toBeUndefined()
  })
})
