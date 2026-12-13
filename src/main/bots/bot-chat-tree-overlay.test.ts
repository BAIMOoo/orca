import { describe, expect, it } from 'vitest'
import type { AgentStatusIpcPayload } from '../../shared/agent-status/contracts/agent-status-ipc-payload'
import type { AgentListVerdict } from '../../shared/agent-status/presentation/agent-list-status'
import type { Automation } from '../../shared/automations/automation-definition'
import {
  AUTOMATION_RUN_CANCELLED_ERROR,
  type AutomationRun
} from '../../shared/automations/history/automation-run'
import { makeTestBot } from './bot.test-fixture'
import type { BotChatBaseChat, BotChatInputs } from './bot-chat-tree-base'
import { overlayBotChats } from './bot-chat-tree-overlay'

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

function unreadVerdict(): AgentListVerdict {
  return {
    listed: true,
    status: 'done',
    unread: true,
    clearable: true,
    sortAt: 2_000,
    title: ''
  }
}

describe('overlayBotChats main-agent turnVerdict and turnDone gating', () => {
  it('emits turnVerdict and withholds turnDone/unread for failure, interruption, cancellation, superseded, unconfirmed, and sessionBoundary', () => {
    const cases: {
      chatId: string
      row: Partial<AgentStatusIpcPayload>
      expectedVerdict: string
      expectedLive: 'idle' | 'replying' | 'needs-you'
    }[] = [
      {
        chatId: 'failed',
        row: {
          state: 'done',
          mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: 2_100 }
        },
        expectedVerdict: 'failure',
        expectedLive: 'idle'
      },
      {
        chatId: 'failed-with-children',
        row: {
          state: 'working',
          mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: 2_150 }
        },
        expectedVerdict: 'failure',
        expectedLive: 'replying'
      },
      {
        chatId: 'interrupted-host',
        row: {
          state: 'done',
          mainAgent: { state: 'done', outcome: 'interruption', stateStartedAt: 2_200 }
        },
        expectedVerdict: 'interruption',
        expectedLive: 'idle'
      },
      {
        chatId: 'cancelled',
        row: {
          state: 'done',
          interrupted: true,
          mainAgent: { state: 'done', outcome: 'cancellation', stateStartedAt: 2_300 }
        },
        expectedVerdict: 'cancellation',
        expectedLive: 'idle'
      },
      {
        chatId: 'legacy-interrupted',
        row: {
          state: 'done',
          interrupted: true,
          stateStartedAt: 2_350
        },
        expectedVerdict: 'cancellation',
        expectedLive: 'idle'
      },
      {
        chatId: 'superseded',
        row: {
          state: 'done',
          mainAgent: { state: 'done', outcome: 'superseded', stateStartedAt: 2_400 }
        },
        expectedVerdict: 'superseded',
        expectedLive: 'idle'
      },
      {
        chatId: 'unconfirmed',
        row: {
          state: 'done',
          mainAgent: { state: 'done', outcome: 'unconfirmed', stateStartedAt: 2_450 }
        },
        expectedVerdict: 'unconfirmed',
        expectedLive: 'idle'
      },
      {
        chatId: 'boundary',
        row: {
          state: 'done',
          sessionBoundary: true,
          stateStartedAt: 2_500
        },
        expectedVerdict: 'sessionBoundary',
        expectedLive: 'idle'
      }
    ]

    const chats = cases.map(({ chatId }) => baseChat(chatId))
    const rowByPaneKey = new Map(
      cases.map(({ chatId, row }) => [`chat:${chatId}`, statusRow(`chat:${chatId}`, row)])
    )
    const readVerdicts: Record<string, AgentListVerdict> = Object.fromEntries(
      cases.map(({ chatId }) => [`chat:${chatId}`, unreadVerdict()])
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
      expect(result?.unread).toBe(false)
    }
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

  it('projects terminal-only automation run failure, cancellation, and completion verdicts without emitting fake turnDone', () => {
    const auto = makeAutomation('auto-1', 'Nightly')
    const overlaid = overlayBotChats(
      [],
      baseInputs({
        automationById: new Map([[auto.id, auto]]),
        runs: [
          makeRun({ id: 'run-fail', status: 'dispatch_failed', dispatchedAt: 4_000 }),
          makeRun({
            id: 'run-cancel',
            status: 'dispatch_failed',
            error: AUTOMATION_RUN_CANCELLED_ERROR,
            dispatchedAt: 4_200
          }),
          makeRun({ id: 'run-ok', status: 'completed', dispatchedAt: 4_500 })
        ]
      }),
      {
        rowByPaneKey: new Map(),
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
    expect(overlaid.find((entry) => entry.chatId === 'run:run-cancel')).toMatchObject({
      live: 'idle',
      turnVerdict: 'cancellation',
      turnVerdictAt: 4_200,
      unread: false
    })
    expect(overlaid.find((entry) => entry.chatId === 'run:run-ok')).toMatchObject({
      live: 'idle',
      turnVerdict: 'success',
      turnVerdictAt: 4_500,
      unread: false
    })
  })
})
