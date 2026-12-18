// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import { MinimalSidebarBotsView } from './MinimalSidebarBotsView'
import { MinimalSidebarDrag } from './MinimalSidebarDrag'
import {
  formatMinimalSidebarActivitySourceLabel,
  MinimalSidebarHoverPeek,
  resolveMinimalSidebarPeekDisplayKind
} from './MinimalSidebarHoverPeek'
import { translate } from '@/i18n/i18n'
import { MinimalSidebarWorkingViewList } from './MinimalSidebarWorkingView'
import type {
  MinimalSidebarAttributedItem,
  MinimalSidebarBotGroup,
  MinimalSidebarBotSummary,
  MinimalSidebarRow
} from './minimal-sidebar-types'
import type {
  MinimalSidebarWorkingBackground,
  MinimalSidebarWorkingView
} from './minimal-sidebar-working-view'

const NOOP = (): void => {}
const FIXED_NOW = 1_700_000_010_000

const sessionMenuHandlers = {
  onRenameSession: NOOP,
  onMarkRowRead: NOOP,
  onMarkRowUnread: NOOP,
  onSettleRow: NOOP,
  onRestoreRow: NOOP,
  onTogglePinSession: NOOP,
  onCopyText: NOOP,
  onCloseSessionTab: NOOP,
  onDeleteSession: NOOP,
  onDeleteSessionBranch: NOOP
}

const botMenuHandlers = {
  onRenameBot: NOOP,
  onToggleBotPaused: NOOP,
  onMarkBotRead: NOOP,
  onCopyText: NOOP,
  onShareBot: NOOP,
  onOpenBotSettings: NOOP
}

const botChatMenuHandlers = {
  onRenameSession: NOOP,
  onMarkRowRead: NOOP,
  onMarkRowUnread: NOOP,
  onSettleRow: NOOP,
  onRestoreRow: NOOP,
  onCopyText: NOOP,
  onDeleteSession: NOOP
}

function makeBotSummary(
  overrides: Partial<MinimalSidebarBotSummary> = {}
): MinimalSidebarBotSummary {
  const bot = overrides.bot ?? makeTestBot({ id: 'reviewer', name: 'Reviewer' })
  return {
    botKey: `local\u0000${bot.id}`,
    bot,
    name: bot.name,
    hostId: 'local',
    hostLabel: 'Local',
    homePath: '/work/reviewer',
    offline: false,
    sidebarIndex: 0,
    listedNeedsOwner: 0,
    fallbackStatus: 'idle',
    homeStatus: 'idle',
    fallbackUnread: false,
    active: false,
    ...overrides
  }
}

function makeChatRow(
  botSummary: MinimalSidebarBotSummary,
  overrides: Partial<MinimalSidebarRow> & {
    readonly chatId: string
    readonly home?: boolean
  }
): MinimalSidebarRow {
  const isHome = Boolean(overrides.home)
  const chat: BotChatTreeChat = {
    chatId: overrides.chatId,
    title: overrides.title ?? overrides.chatId,
    origin: isHome ? 'home' : 'side',
    live:
      overrides.status === 'needs_you'
        ? 'needs-you'
        : overrides.status === 'working'
          ? 'replying'
          : 'idle',
    lastActiveAt: overrides.lastActivityAt ?? 1_000,
    unread: overrides.unread ?? false,
    closed: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0
  }
  return {
    id: isHome ? `bot-home:${botSummary.botKey}` : `chat:${botSummary.botKey}:${overrides.chatId}`,
    kind: isHome ? 'bot_home' : 'chat',
    origin: isHome ? 'home' : 'side',
    isHomeChat: isHome,
    isTopicChat: !isHome,
    botKey: botSummary.botKey,
    botId: botSummary.bot.id,
    botName: botSummary.name,
    hostId: 'local',
    hostLabel: 'Local',
    title: overrides.title ?? (isHome ? 'Home Chat' : overrides.chatId),
    summary: overrides.summary ?? '',
    ...(overrides.question ? { question: overrides.question } : {}),
    status: overrides.status ?? 'idle',
    unread: overrides.unread ?? false,
    lastActivityAt: overrides.lastActivityAt ?? 1_000,
    repoName: '',
    branch: '',
    path: '/work/reviewer',
    selected: false,
    target: isHome
      ? { kind: 'bot_home', bot: botSummary.bot }
      : { kind: 'chat', bot: botSummary.bot, chat }
  }
}

function makeAttributedItem(
  overrides: Partial<MinimalSidebarAttributedItem> = {}
): MinimalSidebarAttributedItem {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal BotItem test fixture.
  const rawItem = {
    uid: overrides.uid ?? 'item-17',
    number: overrides.number ?? 17,
    title: overrides.title ?? 'Approve prod deploy',
    status: 'needs_you'
  } as unknown as BotItem
  return {
    uid: 'item-17',
    number: 17,
    title: 'Approve prod deploy',
    itemStatus: 'needs_you',
    status: 'needs_you',
    summary: 'Waiting for sign-off',
    question: 'Ship hotfix to prod?',
    unread: true,
    lastActivityAt: 5_000,
    item: rawItem,
    ...overrides
  }
}

function parseHexRgb(hex: string): readonly [number, number, number] {
  const clean = hex.trim().replace(/^#/, '')
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16)
  ]
}

function mixSrgbHex(
  fgHex: string,
  bgHex: string,
  fgPercent: number
): readonly [number, number, number] {
  const fg = parseHexRgb(fgHex)
  const bg = parseHexRgb(bgHex)
  const ratio = fgPercent / 100
  return [
    Math.round(fg[0] * ratio + bg[0] * (1 - ratio)),
    Math.round(fg[1] * ratio + bg[1] * (1 - ratio)),
    Math.round(fg[2] * ratio + bg[2] * (1 - ratio))
  ]
}

function relativeLuminance(rgb: readonly [number, number, number]): number {
  const channel = (value: number): number => {
    const srgb = value / 255
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2])
}

function contrastRatio(
  left: readonly [number, number, number],
  right: readonly [number, number, number]
): number {
  const l1 = relativeLuminance(left)
  const l2 = relativeLuminance(right)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('MinimalSidebar v3.3 HoverPeek display classification', () => {
  it('labels Bot parent hover/focus as Bot overview with highest-priority source and keeps real Home child labeled Home chat', () => {
    const botSummary = makeBotSummary()
    const idleHome = makeChatRow(botSummary, {
      chatId: 'home-1',
      home: true,
      title: 'Home Chat',
      summary: 'Stale idle home summary',
      status: 'idle',
      lastActivityAt: 1_000
    })
    const waitingTopic = makeChatRow(botSummary, {
      chatId: 'topic-release',
      title: 'Release v3.3',
      summary: 'Waiting for confirmation',
      question: 'Approve production cutover?',
      status: 'needs_you',
      unread: true,
      lastActivityAt: 4_000
    })
    const workingTopic = makeChatRow(botSummary, {
      chatId: 'topic-ci',
      title: 'Run CI checks',
      summary: 'Executing vitest suite',
      status: 'working',
      lastActivityAt: 3_000
    })
    const groupWithActiveTopics: MinimalSidebarBotGroup = {
      bot: botSummary,
      homeRow: idleHome,
      topicRows: [waitingTopic, workingTopic],
      rows: [idleHome, waitingTopic, workingTopic],
      counts: { needsYou: 1, failed: 0, working: 1, doneUnread: 0, urgent: 1 },
      dotStatus: 'needs_you',
      countTone: 'yellow',
      priority: 4,
      lastActivityAt: 4_000
    }

    const onHoverStart = vi.fn<(row: MinimalSidebarRow, element: HTMLElement) => void>()
    const { container, rerender } = render(
      <MinimalSidebarDrag disabled={false} onReorder={NOOP} onSettle={NOOP} onRestore={NOOP}>
        <MinimalSidebarBotsView
          groups={[groupWithActiveTopics]}
          personalProjectSessions={[]}
          personalSessionsOpen={false}
          onTogglePersonalSessions={NOOP}
          expandedBotKeys={new Set([botSummary.botKey])}
          query=""
          now={FIXED_NOW}
          onToggleBot={NOOP}
          onSelectBot={NOOP}
          onSelectRow={NOOP}
          onSettleRow={NOOP}
          onHoverStart={onHoverStart}
          onHoverEnd={NOOP}
          sessionMenuHandlers={sessionMenuHandlers}
          botMenuHandlers={botMenuHandlers}
          botChatMenuHandlers={botChatMenuHandlers}
        />
      </MinimalSidebarDrag>
    )

    // 1. Hovering Bot parent row reports Bot overview and surfaces the waiting Topic instead of idle Home.
    const parentRow = container.querySelector<HTMLElement>('.orca-ms-row.is-group')!
    fireEvent.mouseEnter(parentRow)
    const overviewRow = onHoverStart.mock.calls[0]?.[0]
    expect(overviewRow).toBeTruthy()
    expect(overviewRow!.id).toBe(`bot-group:${botSummary.botKey}`)
    expect(overviewRow!.target.kind).toBe('bot_home')
    expect(resolveMinimalSidebarPeekDisplayKind(overviewRow!)).toBe('bot_overview')
    expect(resolveMinimalSidebarPeekDisplayKind({ ...overviewRow! })).toBe('bot_overview')

    const peekView = render(
      <MinimalSidebarHoverPeek peek={{ row: overviewRow!, top: 20, left: 260 }} />
    )
    const peekEl = document.querySelector<HTMLElement>('.orca-ms-peek')!
    expect(peekEl.getAttribute('data-peek-kind')).toBe('bot_overview')
    expect(peekEl.querySelector('.orca-ms-peek-top')?.textContent).toContain(
      'Reviewer · Bot overview'
    )
    expect(peekEl.querySelector('.orca-ms-peek-top')?.textContent).toContain('Needs you')
    expect(peekEl.querySelector('.orca-ms-peek-top')?.textContent).not.toContain('Home chat')
    expect(peekEl.querySelector('.orca-ms-peek-summary')?.textContent).toContain('1 Needs you')
    expect(peekEl.querySelector('.orca-ms-peek-summary')?.textContent).toContain('Release v3.3')
    expect(peekEl.querySelector('.orca-ms-peek-summary')?.textContent).toContain(
      'Approve production cutover?'
    )
    expect(peekEl.querySelector('.orca-ms-peek-summary')?.textContent).not.toContain(
      'Stale idle home summary'
    )

    // 2. Hovering the genuine Home Chat child row still labels it Home chat.
    onHoverStart.mockClear()
    const realHomeRowEl = container.querySelector<HTMLElement>('[data-bot-home-row] .orca-ms-row')!
    fireEvent.mouseEnter(realHomeRowEl)
    const realHomePeekRow = onHoverStart.mock.calls[0]?.[0]
    expect(realHomePeekRow).toBeTruthy()
    expect(resolveMinimalSidebarPeekDisplayKind(realHomePeekRow!)).toBe('home_chat')

    peekView.rerender(
      <MinimalSidebarHoverPeek peek={{ row: realHomePeekRow!, top: 20, left: 260 }} />
    )
    expect(document.querySelector('.orca-ms-peek')?.getAttribute('data-peek-kind')).toBe(
      'home_chat'
    )
    expect(document.querySelector('.orca-ms-peek-top')?.textContent).toContain(
      'Reviewer · Home chat'
    )
    expect(document.querySelector('.orca-ms-peek-top')?.textContent).not.toContain('Bot overview')

    // 3. Focusing Bot parent row when only collapsed background workers are running never leaks idle Home summary.
    const fallbackGroup: MinimalSidebarBotGroup = {
      bot: makeBotSummary({
        fallbackStatus: 'working',
        fallbackWorkerCounts: { needsYou: 0, failed: 0, working: 2 }
      }),
      homeRow: idleHome,
      topicRows: [],
      rows: [idleHome],
      counts: { needsYou: 0, failed: 0, working: 2, doneUnread: 0, urgent: 0 },
      dotStatus: 'working',
      countTone: 'blue',
      priority: 2,
      lastActivityAt: 6_000
    }
    onHoverStart.mockClear()
    rerender(
      <MinimalSidebarDrag disabled={false} onReorder={NOOP} onSettle={NOOP} onRestore={NOOP}>
        <MinimalSidebarBotsView
          groups={[fallbackGroup]}
          personalProjectSessions={[]}
          personalSessionsOpen={false}
          onTogglePersonalSessions={NOOP}
          expandedBotKeys={new Set()}
          query=""
          now={FIXED_NOW}
          onToggleBot={NOOP}
          onSelectBot={NOOP}
          onSelectRow={NOOP}
          onSettleRow={NOOP}
          onHoverStart={onHoverStart}
          onHoverEnd={NOOP}
          sessionMenuHandlers={sessionMenuHandlers}
          botMenuHandlers={botMenuHandlers}
          botChatMenuHandlers={botChatMenuHandlers}
        />
      </MinimalSidebarDrag>
    )
    fireEvent.focus(container.querySelector<HTMLElement>('.orca-ms-bot-main')!)
    const fallbackOverviewRow = onHoverStart.mock.calls[0]?.[0]
    expect(fallbackOverviewRow).toBeTruthy()
    peekView.rerender(
      <MinimalSidebarHoverPeek peek={{ row: fallbackOverviewRow!, top: 20, left: 260 }} />
    )
    expect(document.querySelector('.orca-ms-peek-top')?.textContent).toContain(
      'Reviewer · Bot overview'
    )
    expect(document.querySelector('.orca-ms-peek-top')?.textContent).not.toContain('Home chat')
    expect(document.querySelector('.orca-ms-peek-summary')?.textContent).toContain('2 Working')
    expect(document.querySelector('.orca-ms-peek-summary')?.textContent).toContain(
      'Background activity running'
    )
    expect(document.querySelector('.orca-ms-peek-summary')?.textContent).not.toContain(
      'Stale idle home summary'
    )
    peekView.unmount()
  })

  it('labels all Working background rows as Bot background while keeping genuine Home Chat rows as Home chat', () => {
    const botA = makeBotSummary({ bot: makeTestBot({ id: 'bot-a', name: 'Alpha Bot' }) })
    const botB = makeBotSummary({ bot: makeTestBot({ id: 'bot-b', name: 'Beta Bot' }) })
    const botC = makeBotSummary({ bot: makeTestBot({ id: 'bot-c', name: 'Gamma Bot' }) })
    const botHome = makeBotSummary({ bot: makeTestBot({ id: 'bot-h', name: 'Delta Bot' }) })

    const itemEntry: MinimalSidebarWorkingBackground = {
      kind: 'background',
      id: `working-background:${botA.botKey}`,
      bot: botA,
      source: { kind: 'unassigned_item', item: makeAttributedItem() },
      status: 'needs_you',
      lastActivityAt: 5_000
    }
    const failedWorkerEntry: MinimalSidebarWorkingBackground = {
      kind: 'background',
      id: `working-background:${botB.botKey}`,
      bot: botB,
      source: {
        kind: 'failed_worker',
        worker: {
          worktreeIdentity: 'local::wt-1',
          worktreeId: 'wt-1',
          lastActivityAt: 4_000
        }
      },
      status: 'failed',
      lastActivityAt: 4_000
    }
    const statusEntry: MinimalSidebarWorkingBackground = {
      kind: 'background',
      id: `working-background:${botC.botKey}`,
      bot: botC,
      source: { kind: 'bot_status' },
      status: 'working',
      lastActivityAt: 3_000
    }
    const workingHomeRow = makeChatRow(botHome, {
      chatId: 'home-live',
      home: true,
      title: 'Home Chat',
      summary: 'Coordinating active work',
      status: 'working',
      lastActivityAt: 2_000
    })

    const workingView: MinimalSidebarWorkingView = {
      totalCount: 4,
      matchedCount: 4,
      badgeStatus: 'needs_you',
      sections: [
        { status: 'needs_you', entries: [itemEntry] },
        { status: 'failed', entries: [failedWorkerEntry] },
        {
          status: 'working',
          entries: [
            statusEntry,
            {
              kind: 'conversation',
              id: workingHomeRow.id,
              row: workingHomeRow,
              status: 'working',
              lastActivityAt: workingHomeRow.lastActivityAt
            }
          ]
        }
      ]
    }

    const onHoverStart = vi.fn<(row: MinimalSidebarRow, element: HTMLElement) => void>()
    const { container } = render(
      <MinimalSidebarWorkingViewList
        workingView={workingView}
        query=""
        now={FIXED_NOW}
        showMachineBadge={false}
        activeDevice="all"
        onSelectRow={NOOP}
        onSelectBackground={NOOP}
        onClearQuery={NOOP}
        onHoverStart={onHoverStart}
        onHoverEnd={NOOP}
        onScroll={NOOP}
        onMouseLeave={NOOP}
        sessionMenuHandlers={sessionMenuHandlers}
        botChatMenuHandlers={botChatMenuHandlers}
        botMenuHandlers={botMenuHandlers}
      />
    )

    const peekView = render(<MinimalSidebarHoverPeek peek={null} />)
    for (const [sourceKind, expectedBotName] of [
      ['unassigned_item', 'Alpha Bot'],
      ['failed_worker', 'Beta Bot'],
      ['bot_status', 'Gamma Bot']
    ] as const) {
      onHoverStart.mockClear()
      const rowBtn = container.querySelector<HTMLElement>(
        `[data-working-bg-source="${sourceKind}"]`
      )!
      fireEvent.mouseEnter(rowBtn)
      const peekRow = onHoverStart.mock.calls[0]?.[0]
      expect(peekRow).toBeTruthy()
      expect(peekRow!.target.kind).toBe('bot_home')
      expect(resolveMinimalSidebarPeekDisplayKind(peekRow!)).toBe('bot_background')
      expect(resolveMinimalSidebarPeekDisplayKind({ ...peekRow! })).toBe('bot_background')

      peekView.rerender(<MinimalSidebarHoverPeek peek={{ row: peekRow!, top: 20, left: 260 }} />)
      const topText = document.querySelector('.orca-ms-peek-top')?.textContent ?? ''
      expect(document.querySelector('.orca-ms-peek')?.getAttribute('data-peek-kind')).toBe(
        'bot_background'
      )
      expect(topText).toContain(`${expectedBotName} · Bot background`)
      expect(topText).not.toContain('Home chat')
    }

    // Genuine Home Chat conversation row in Working view still shows Home chat.
    onHoverStart.mockClear()
    const convBtn = container.querySelector<HTMLElement>(
      '[data-working-entry-kind="conversation"]'
    )!
    fireEvent.focus(convBtn)
    const homePeekRow = onHoverStart.mock.calls[0]?.[0]
    expect(homePeekRow).toBeTruthy()
    expect(resolveMinimalSidebarPeekDisplayKind(homePeekRow!)).toBe('home_chat')
    peekView.rerender(<MinimalSidebarHoverPeek peek={{ row: homePeekRow!, top: 20, left: 260 }} />)
    expect(document.querySelector('.orca-ms-peek-top')?.textContent).toContain(
      'Delta Bot · Home chat'
    )
    peekView.unmount()
  })

  it('formats all v3.3 hover-peek activity source labels deterministically', () => {
    expect(
      formatMinimalSidebarActivitySourceLabel({ kind: 'home_workers', count: 2 }, translate)
    ).toBe('Home chat replied, 2 worker(s) running')
    expect(
      formatMinimalSidebarActivitySourceLabel(
        { kind: 'home_workers', count: 2, workerStatus: 'working' },
        translate
      )
    ).toBe('Home chat replied, 2 worker(s) running')
    expect(
      formatMinimalSidebarActivitySourceLabel(
        { kind: 'home_workers', count: 1, workerStatus: 'needs_you' },
        translate
      )
    ).toBe('1 worker(s) awaiting your approval')
    expect(
      formatMinimalSidebarActivitySourceLabel(
        { kind: 'home_workers', count: 3, workerStatus: 'failed' },
        translate
      )
    ).toBe('3 worker(s) failed')
    expect(
      formatMinimalSidebarActivitySourceLabel(
        { kind: 'home_workers', count: 1 },
        translate,
        'needs_you'
      )
    ).toBe('1 worker(s) awaiting your approval')
    expect(
      formatMinimalSidebarActivitySourceLabel(
        { kind: 'home_workers', count: 2 },
        translate,
        'failed'
      )
    ).toBe('2 worker(s) failed')
    expect(
      formatMinimalSidebarActivitySourceLabel({ kind: 'closed_topic_handover' }, translate)
    ).toBe('Handed over from closed topic')
    expect(formatMinimalSidebarActivitySourceLabel({ kind: 'handed_over_agent' }, translate)).toBe(
      'Background agent in handed-over workspace'
    )
    expect(formatMinimalSidebarActivitySourceLabel({ kind: 'items_active' }, translate)).toBe(
      'Active items'
    )
    expect(formatMinimalSidebarActivitySourceLabel({ kind: 'paired_ask' }, translate)).toBe(
      'Awaiting paired server approval'
    )
  })

  it('renders .orca-ms-peek-source for live Home Chat activity sources and Settled status for settled rows', () => {
    const botSummary = makeBotSummary()
    const homeWithWorkers: MinimalSidebarRow = {
      ...makeChatRow(botSummary, {
        chatId: 'home-workers',
        home: true,
        title: 'Home Chat',
        status: 'working'
      }),
      activitySource: { kind: 'home_workers', count: 2, workerStatus: 'working' }
    }
    const peekView = render(
      <MinimalSidebarHoverPeek peek={{ row: homeWithWorkers, top: 20, left: 260 }} />
    )
    expect(document.querySelector('.orca-ms-peek .orca-ms-peek-source')?.textContent).toBe(
      'Home chat replied, 2 worker(s) running'
    )

    const homeWithWaitingWorker: MinimalSidebarRow = {
      ...homeWithWorkers,
      status: 'needs_you',
      activitySource: { kind: 'home_workers', count: 1, workerStatus: 'needs_you' }
    }
    peekView.rerender(
      <MinimalSidebarHoverPeek peek={{ row: homeWithWaitingWorker, top: 20, left: 260 }} />
    )
    expect(document.querySelector('.orca-ms-peek .orca-ms-peek-source')?.textContent).toBe(
      '1 worker(s) awaiting your approval'
    )

    const homeWithFailedWorker: MinimalSidebarRow = {
      ...homeWithWorkers,
      status: 'failed',
      activitySource: { kind: 'home_workers', count: 2, workerStatus: 'failed' }
    }
    peekView.rerender(
      <MinimalSidebarHoverPeek peek={{ row: homeWithFailedWorker, top: 20, left: 260 }} />
    )
    expect(document.querySelector('.orca-ms-peek .orca-ms-peek-source')?.textContent).toBe(
      '2 worker(s) failed'
    )

    const legacyNeedsYouWorker: MinimalSidebarRow = {
      ...homeWithWorkers,
      status: 'needs_you',
      activitySource: { kind: 'home_workers', count: 1 }
    }
    peekView.rerender(
      <MinimalSidebarHoverPeek peek={{ row: legacyNeedsYouWorker, top: 20, left: 260 }} />
    )
    expect(document.querySelector('.orca-ms-peek .orca-ms-peek-source')?.textContent).toBe(
      '1 worker(s) awaiting your approval'
    )

    const handedOverHome: MinimalSidebarRow = {
      ...homeWithWorkers,
      status: 'needs_you',
      activitySource: { kind: 'closed_topic_handover' }
    }
    peekView.rerender(
      <MinimalSidebarHoverPeek peek={{ row: handedOverHome, top: 20, left: 260 }} />
    )
    expect(document.querySelector('.orca-ms-peek .orca-ms-peek-source')?.textContent).toBe(
      'Handed over from closed topic'
    )

    const settledTopic: MinimalSidebarRow = {
      ...makeChatRow(botSummary, {
        chatId: 'topic-settled',
        title: 'Archived topic',
        status: 'idle'
      }),
      settledState: 'settled'
    }
    peekView.rerender(<MinimalSidebarHoverPeek peek={{ row: settledTopic, top: 20, left: 260 }} />)
    expect(document.querySelector('.orca-ms-peek-top')?.textContent).toContain('Settled')
    expect(document.querySelector('.orca-ms-peek .orca-ms-peek-source')).toBeNull()
    peekView.unmount()
  })
})

function readMinimalSidebarLocale(filePath: string): Record<string, string> {
  const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf8'))
  if (typeof parsed !== 'object' || parsed === null || !('minimalSidebar' in parsed)) {
    throw new Error(`Missing minimalSidebar namespace in ${filePath}`)
  }
  const section: unknown = Reflect.get(parsed, 'minimalSidebar')
  if (typeof section !== 'object' || section === null) {
    throw new Error(`Invalid minimalSidebar namespace in ${filePath}`)
  }
  const entries: Record<string, string> = {}
  for (const [key, value] of Object.entries(section)) {
    if (typeof value === 'string') {
      entries[key] = value
    }
  }
  return entries
}

describe('MinimalSidebar v3.3 CSS tokens, contrast, and i18n parity', () => {
  const cssPath = path.resolve(__dirname, 'minimal-sidebar.css')
  const enPath = path.resolve(__dirname, '../../i18n/locales/en.json')
  const zhPath = path.resolve(__dirname, '../../i18n/locales/zh.json')

  it('defines settled lavender check, high-contrast idle ring meeting WCAG 1.4.11 >= 3.0:1 across all light/dark surfaces, and dual-action layout CSS', () => {
    const css = readFileSync(cssPath, 'utf8')
    const lightRootMatch = /\.orca-ms-root\s*\{([\s\S]*?)\n\}/.exec(css)
    const darkRootMatch = /\.dark\s+\.orca-ms-root\s*\{([\s\S]*?)\n\}/.exec(css)
    expect(lightRootMatch).toBeTruthy()
    expect(darkRootMatch).toBeTruthy()
    const lightRoot = lightRootMatch![1]!
    const darkRoot = darkRootMatch![1]!

    // 1. Settled lavender check tokens and CSS rule without altering .is-idle or .is-muted.
    const lightSettledHex = /--ms-settled-dot:\s*(#[0-9a-fA-F]{6})/.exec(lightRoot)?.[1]
    const darkSettledHex = /--ms-settled-dot:\s*(#[0-9a-fA-F]{6})/.exec(darkRoot)?.[1]
    expect(lightSettledHex?.toLowerCase()).toBe('#7c52bd')
    expect(darkSettledHex?.toLowerCase()).toBe('#b79ced')
    const settledRule = /\.orca-ms-dot\.is-settled\s*\{([\s\S]*?)\n\}/.exec(css)?.[1]
    expect(settledRule).toBeTruthy()
    expect(settledRule).toMatch(/background:\s*transparent;/)
    expect(settledRule).not.toMatch(/background:\s*var\(--ms-settled-dot\);/)
    expect(settledRule).toMatch(/border-radius:\s*0;/)
    expect(settledRule).toMatch(/width:\s*11px;/)
    expect(settledRule).toMatch(/height:\s*11px;/)
    expect(settledRule).toMatch(/flex:\s*0 0 11px;/)
    expect(settledRule).toMatch(/margin-inline:\s*-2px;/)
    expect(settledRule).toMatch(/display:\s*inline-flex;/)
    expect(settledRule).toMatch(/align-items:\s*center;/)
    expect(settledRule).toMatch(/justify-content:\s*center;/)
    expect(settledRule).toMatch(/color:\s*var\(--ms-settled-dot\);/)
    expect(css).toMatch(
      /\.orca-ms-settled-check\s*\{\s*width:\s*11px;\s*height:\s*11px;\s*display:\s*block;\s*\}/
    )
    expect(css).toMatch(
      /\.orca-ms-dot\.is-idle\s*\{\s*background:\s*transparent;\s*border:\s*1\.5px solid var\(--ms-idle-ring\);/
    )

    // 2. Idle ring color-mix stroke contrast meets WCAG 1.4.11 >= 3.0:1 on sidebar, selected, dark-blue selected, and drawer.
    const lightIdlePct = Number(
      /--ms-idle-ring:\s*color-mix\(in srgb,\s*var\(--ms-ink\)\s*(\d+)%,\s*var\(--ms-sidebar\)\)/.exec(
        lightRoot
      )?.[1]
    )
    const darkIdlePct = Number(
      /--ms-idle-ring:\s*color-mix\(in srgb,\s*var\(--ms-ink\)\s*(\d+)%,\s*var\(--ms-sidebar\)\)/.exec(
        darkRoot
      )?.[1]
    )
    expect(Number.isFinite(lightIdlePct)).toBe(true)
    expect(Number.isFinite(darkIdlePct)).toBe(true)

    const lightSettledRgb = parseHexRgb(lightSettledHex!)
    const darkSettledRgb = parseHexRgb(darkSettledHex!)
    const lightIdleRgb = mixSrgbHex('#0a0a0a', '#f5f5f5', lightIdlePct)
    const darkIdleRgb = mixSrgbHex('#f0f0f0', '#2a2a2a', darkIdlePct)
    const darkBlueIdleRgb = mixSrgbHex('#f0f0f0', '#222429', darkIdlePct)

    for (const bg of ['#f5f5f5', '#ffffff', '#f0f0f0', '#eaeaea']) {
      expect(contrastRatio(lightSettledRgb, parseHexRgb(bg))).toBeGreaterThanOrEqual(3)
      expect(contrastRatio(lightIdleRgb, parseHexRgb(bg))).toBeGreaterThanOrEqual(3)
    }
    for (const bg of ['#2a2a2a', '#353535', '#293f65', '#252525']) {
      expect(contrastRatio(darkSettledRgb, parseHexRgb(bg))).toBeGreaterThanOrEqual(3)
      expect(contrastRatio(darkIdleRgb, parseHexRgb(bg))).toBeGreaterThanOrEqual(3)
    }
    expect(contrastRatio(darkBlueIdleRgb, parseHexRgb('#293f65'))).toBeGreaterThanOrEqual(3)

    // 3. Dual row-actions non-overlapping flex layout rules (desktop hover, focus-within, narrow container, touch).
    expect(css).toMatch(
      /\.orca-ms-row-actions\s*\{[^}]*position:\s*absolute;[^}]*display:\s*inline-flex;[^}]*gap:\s*2px;/
    )
    expect(css).toMatch(
      /\.orca-ms-row-actions::before\s*\{[^}]*linear-gradient\(to right, transparent, var\(--ms-row-surface\)\)/
    )
    expect(css).toContain('.orca-ms-row-actions:focus-within')
    expect(css).toMatch(/@media\s*\(hover:\s*none\)\s*\{[\s\S]*\.orca-ms-row-actions/)
    expect(css).toMatch(/@container\s*\(max-width:\s*251\.99px\)\s*\{[\s\S]*\.orca-ms-row-actions/)
    expect(css).toContain('.orca-ms-peek-source')
    expect(css).not.toContain('.is-done-viewed')
  })

  it('keeps en.json and zh.json minimalSidebar keys 100% symmetric with all v3.3 copy', () => {
    const en = readMinimalSidebarLocale(enPath)
    const zh = readMinimalSidebarLocale(zhPath)

    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
    expect(en.statusDoneViewed).toBeUndefined()
    expect(en.statusHomeUnread).toBeUndefined()
    expect(en.viewTabBotsCountAria).toBeUndefined()

    const expectedPairs: Record<string, readonly [string, string]> = {
      kindBotOverview: ['Bot overview', 'Bot 总览'],
      kindBotBackground: ['Bot background', 'Bot 后台'],
      markRead: ['Mark as read', '标为已读'],
      markUnread: ['Mark as unread', '标为未读'],
      statusDoneUnread: ['Done · unread', '刚完成·未读'],
      statusSettled: ['Settled', '已收尾'],
      viewTabUnreadAria: ['{{label}}, {{count}} unread', '{{label}}，{{count}} 条未读'],
      activitySourceHomeWorkers: [
        'Home chat replied, {{count}} worker(s) running',
        '主对话已回复，{{count}} 个 Worker 运行中'
      ],
      activitySourceHomeWorkersNeedsYou: [
        '{{count}} worker(s) awaiting your approval',
        '{{count}} 个 Worker 等待你的审批'
      ],
      activitySourceHomeWorkersFailed: [
        '{{count}} worker(s) failed',
        '{{count}} 个 Worker 执行失败'
      ],
      activitySourceClosedTopicHandover: ['Handed over from closed topic', '已关闭专题转交'],
      activitySourceHandedOverAgent: [
        'Background agent in handed-over workspace',
        '移交工作区后台运行中'
      ],
      activitySourceItemsActive: ['Active items', '事项进行中'],
      activitySourcePairedAsk: ['Awaiting paired server approval', '等待配对服务器确认'],
      botOverviewCount: ['{{count}} {{status}}', '{{count}} 项{{status}}']
    }

    for (const [key, [expectedEn, expectedZh]] of Object.entries(expectedPairs)) {
      expect(en[key]).toBe(expectedEn)
      expect(zh[key]).toBe(expectedZh)
    }
  })
})
