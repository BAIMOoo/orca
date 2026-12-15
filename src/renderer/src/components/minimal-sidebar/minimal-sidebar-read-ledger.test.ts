import { describe, expect, it } from 'vitest'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import {
  agentCompletionEvidence,
  hasNewMinimalSidebarCompletion,
  itemCompletionEvidence,
  observeMinimalSidebarRows,
  parseMinimalSidebarReadLedger,
  parseMinimalSidebarReadVersions,
  projectMinimalSidebarReadState,
  updateMinimalSidebarReadState
} from './minimal-sidebar-read-ledger'
import { summarizeStatusCounts } from './minimal-sidebar-settlement'
import type { MinimalSidebarAttributedItem, MinimalSidebarRow } from './minimal-sidebar-types'

const session: MinimalSidebarRow = {
  id: 'session:local\u0000one',
  kind: 'session',
  botKey: null,
  botName: null,
  title: 'Dialogue',
  summary: '',
  hostId: 'local',
  hostLabel: 'Local',
  status: 'idle',
  unread: false,
  lastActivityAt: 500,
  branch: '',
  path: '/dialogue',
  repoName: '',
  selected: false,
  target: {
    kind: 'session',
    worktreeId: 'dialogue',
    hostId: 'local',
    tabId: 'tab-one',
    paneKey: 'chat:one',
    sessionId: 'one',
    isStructuredChat: true
  }
}

function reply(at: number, unread = true, startedAt?: number): MinimalSidebarRow {
  return { ...session, completionEvidence: [{ source: 'turn', at, unread, startedAt }] }
}

describe('local completion versions', () => {
  it.each([
    { first: 'the chat tree', evidence: [] },
    { first: 'a Bot Item', evidence: [{ source: 'item:archived', at: 5, unread: false }] }
  ])('keeps the first read turn gray when $first hydrates first', ({ evidence }) => {
    const hydrated = observeMinimalSidebarRows({}, [{ ...session, completionEvidence: evidence }])
    const history = observeMinimalSidebarRows(hydrated, [reply(700, false)])
    expect(projectMinimalSidebarReadState(session, history).status).toBe('idle')
  })

  it('latches the first completion from a previously observed working turn after native ack', () => {
    const working = observeMinimalSidebarRows({}, [{ ...session, status: 'working' }])
    const completed = observeMinimalSidebarRows(working, [reply(701, false)])
    expect(projectMinimalSidebarReadState(session, completed).status).toBe('done_unread')
  })

  it('latches an observed reply, keeps its identity across reload and preserves a concurrently arriving reply', () => {
    const ledger = observeMinimalSidebarRows({}, [reply(700)])
    const reloaded = parseMinimalSidebarReadLedger(JSON.parse(JSON.stringify(ledger)))
    const afterAck = { ...reply(700, false), lastActivityAt: 8000 }
    expect(observeMinimalSidebarRows(reloaded, [afterAck])).toBe(reloaded)
    const seen = projectMinimalSidebarReadState(afterAck, reloaded)
    expect(seen).toMatchObject({
      status: 'done_unread',
      unread: true,
      canMarkRead: true,
      canMarkUnread: false
    })
    const read = updateMinimalSidebarReadState(reloaded, seen, false)
    const idle = projectMinimalSidebarReadState(afterAck, read)
    expect(idle).toMatchObject({
      status: 'idle',
      unread: false,
      canMarkRead: false,
      canMarkUnread: true
    })
    expect(
      summarizeStatusCounts(
        [seen, { ...seen, id: 'fused', settlementKey: seen.id }, idle],
        undefined,
        { projected: true }
      ).doneUnread
    ).toBe(1)
    expect(summarizeStatusCounts([idle], undefined, { projected: true }).doneUnread).toBe(0)
    expect(
      projectMinimalSidebarReadState(idle, updateMinimalSidebarReadState(read, idle, true)).status
    ).toBe('done_unread')
    const advanced = observeMinimalSidebarRows(read, [reply(701, false)])
    expect(updateMinimalSidebarReadState(advanced, seen, false)).toBe(advanced)
    expect(observeMinimalSidebarRows(advanced, [reply(700)])).toBe(advanced)
    expect(projectMinimalSidebarReadState(session, advanced).status).toBe('done_unread')
  })

  it('rejects a repeated turn even if its end time is restamped, and rejects Stop or empty placeholders', () => {
    const original = reply(700, true, 600)
    const ledger = observeMinimalSidebarRows({}, [original])
    const read = updateMinimalSidebarReadState(
      ledger,
      projectMinimalSidebarReadState(original, ledger),
      false
    )
    expect(observeMinimalSidebarRows(read, [reply(1200, true, 600)])).toBe(read)
    const stopped = { ...original, endedWithoutCompletion: true }
    const green = projectMinimalSidebarReadState(original, ledger)
    const stopLedger = observeMinimalSidebarRows(ledger, [stopped])
    expect(projectMinimalSidebarReadState(stopped, stopLedger)).toMatchObject({
      canMarkUnread: false,
      status: 'idle'
    })
    expect(projectMinimalSidebarReadState(session, stopLedger).canMarkUnread).toBe(false)
    expect(updateMinimalSidebarReadState(stopLedger, green, true)).toBe(stopLedger)
    expect(projectMinimalSidebarReadState(session, {}).canMarkUnread).toBe(false)
    expect(observeMinimalSidebarRows({}, [session])).toEqual({})
    expect(updateMinimalSidebarReadState({}, session, true)).toEqual({})
    expect(updateMinimalSidebarReadState(read, session, true)).toBe(read)
    const newTurn = observeMinimalSidebarRows(stopLedger, [reply(710, false, 605)])
    expect(projectMinimalSidebarReadState(session, newTurn).status).toBe('done_unread')
  })

  it('uses a replacement pane with a separate clock and ignores replay of the superseded pane', () => {
    const first = { ...reply(700), completionPaneKey: 'old' }
    const second = { ...reply(80, false), completionPaneKey: 'new' }
    const ledger = observeMinimalSidebarRows({}, [first])
    const boundary = observeMinimalSidebarRows(ledger, [{ ...second, completionEvidence: [] }])
    expect(projectMinimalSidebarReadState(second, boundary).status).toBe('idle')
    const refreshed = observeMinimalSidebarRows(boundary, [second])
    expect(projectMinimalSidebarReadState(second, refreshed).status).toBe('done_unread')
    expect(observeMinimalSidebarRows(refreshed, [first])).toBe(refreshed)
    expect(projectMinimalSidebarReadState(first, refreshed).status).toBe('idle')
    expect(parseMinimalSidebarReadLedger(JSON.parse(JSON.stringify(refreshed)))).toEqual(refreshed)
  })

  it('tracks independent Item cursors, including a newer cursor after the native seen bit was cleared', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Only these fields identify Item completion evidence.
    const items = [
      { uid: 'A', unread: true, item: { status: 'done', othersLastEventId: 'e16' } },
      { uid: 'B', unread: false, item: { status: 'done', othersLastEventId: 'e19' } },
      { uid: 'C', unread: true, item: { status: 'needs_you', othersLastEventId: 'e20' } },
      { uid: 'D', unread: true, item: { status: 'done', othersLastEventId: 'invalid' } },
      { uid: 'E', unread: true, item: { status: 'done' } }
    ] as unknown as MinimalSidebarAttributedItem[]
    const evidence = itemCompletionEvidence(items)
    expect(evidence).toEqual([
      { source: 'item:A', unread: true, at: 16 },
      { source: 'item:B', unread: false, at: 19 }
    ])
    const row = { ...session, completionEvidence: evidence }
    const ledger = observeMinimalSidebarRows({}, [row])
    const seen = projectMinimalSidebarReadState(row, ledger)
    const read = updateMinimalSidebarReadState(ledger, seen, false)
    expect(hasNewMinimalSidebarCompletion(row, seen.readVersions ?? {})).toBe(false)
    const next = { ...row, completionEvidence: [{ source: 'item:B', unread: false, at: 20 }] }
    expect(hasNewMinimalSidebarCompletion(next, seen.readVersions ?? {})).toBe(true)
    expect(hasNewMinimalSidebarCompletion(next, {})).toBe(false)
    expect(hasNewMinimalSidebarCompletion(row, {})).toBe(true)
    expect(
      projectMinimalSidebarReadState(next, observeMinimalSidebarRows(read, [next])).status
    ).toBe('done_unread')
  })

  it('requires a valid actual completion and never uses observation time as its version', () => {
    const entry: AgentStatusEntry = {
      state: 'done',
      paneKey: 'p',
      stateStartedAt: 70,
      updatedAt: 9000,
      stateHistory: [],
      prompt: ''
    }
    const success: AgentStatusEntry = {
      ...entry,
      mainAgent: { state: 'done', outcome: 'success', stateStartedAt: 69 }
    }
    const identified: AgentStatusEntry = {
      ...entry,
      turnEndDisposition: 'identified',
      turnStartedAt: 40,
      turnEndedAt: 66
    }
    expect(agentCompletionEvidence(success, false)).toEqual({
      source: 'turn',
      at: 69,
      unread: false
    })
    expect(agentCompletionEvidence(entry, true)).toEqual({ source: 'turn', at: 70, unread: true })
    expect(agentCompletionEvidence(identified, false)).toEqual({
      source: 'turn',
      at: 66,
      startedAt: 40,
      unread: false
    })
    for (const invalid of [
      undefined,
      entry,
      { ...entry, interrupted: true },
      { ...success, sessionBoundary: true },
      { ...success, restoredUnconfirmed: true },
      { ...success, state: 'working' as const },
      { ...identified, turnEndedAt: Number.NaN },
      { ...entry, stateStartedAt: -1 }
    ]) {
      expect(agentCompletionEvidence(invalid, false)).toBeUndefined()
    }
    expect(agentCompletionEvidence({ ...entry, stateStartedAt: 0 }, true)).toBeUndefined()
  })

  it('keeps the read state when a terminal acquires a session ID', () => {
    const alias = 'tab:local\u0000project\u0000terminal\u0000pane'
    const row = reply(90)
    const provisional = { ...row, id: alias }
    const ledger = observeMinimalSidebarRows({}, [provisional], { [alias]: 100 })
    const resolved = { ...row, completionAlias: alias }
    expect(ledger[alias]?.versions.turn?.unread).toBe(false)
    const resolvedLedger = observeMinimalSidebarRows(ledger, [resolved])
    expect(resolvedLedger[alias]).toBeUndefined()
    expect(projectMinimalSidebarReadState(row, resolvedLedger)).toMatchObject({
      status: 'idle',
      canMarkUnread: true
    })
    expect(
      projectMinimalSidebarReadState(
        row,
        observeMinimalSidebarRows({}, [resolved], { [alias]: 100 })
      ).status
    ).toBe('idle')
  })

  it('evicts older history while preserving recently observed completion state', () => {
    const history = Object.fromEntries(
      Array.from({ length: 1_100 }, (_, idx) => [
        `session:old-${idx}`,
        { versions: { turn: { at: 700, unread: false } } }
      ])
    )
    const active = { ...reply(700, false), id: 'session:old-0' }
    const ledger = observeMinimalSidebarRows(history, [active])
    const restored = parseMinimalSidebarReadLedger(JSON.parse(JSON.stringify(ledger)))
    expect(restored['session:old-1']).toBeUndefined()
    expect(restored['session:old-1099']?.versions.turn?.at).toBe(700)
    expect(projectMinimalSidebarReadState(active, restored)).toMatchObject({
      status: 'idle',
      canMarkUnread: true
    })
  })

  it('compares a new pane with the archive snapshot and ignores suppressed turns', () => {
    const first = { ...reply(701), completionPaneKey: 'old' }
    const ledger = observeMinimalSidebarRows({}, [first])
    const previous = ledger[first.id]?.versions ?? {}
    const replacement = { ...reply(70), completionPaneKey: 'new' }
    const projected = projectMinimalSidebarReadState(
      replacement,
      observeMinimalSidebarRows(ledger, [replacement])
    )
    expect(hasNewMinimalSidebarCompletion(projected, previous)).toBe(true)
    expect(hasNewMinimalSidebarCompletion(first, previous)).toBe(false)
    expect(
      hasNewMinimalSidebarCompletion({ ...first, completionPaneKey: undefined }, previous)
    ).toBe(false)
    expect(hasNewMinimalSidebarCompletion({ ...replacement, readVersions: {} }, previous)).toBe(
      false
    )
    expect(hasNewMinimalSidebarCompletion(session, previous)).toBe(false)
  })

  it('salvages valid Home records and keeps suppressed or archived rows out of the read projection', () => {
    const malformed = {
      'bot-home:local\u0000home': {
        stopped: true,
        paneKey: 'chat:home',
        retiredPaneKeys: ['old', '', 2],
        versions: {
          turn: { at: 9, unread: false, paneKey: 'chat:home', startedAt: 3, manuallyRead: true },
          'item:ok': { at: 12, unread: true },
          broken: { at: 13, unread: true },
          'item:': { at: 1, unread: true },
          'item:bad': { at: 0, unread: true },
          'item:worse': { at: 1, unread: 1 },
          'item:null': null
        }
      },
      'bot-home:': { versions: {} },
      'chat:invalid': { versions: [] },
      'session:invalid': 5
    }
    expect(parseMinimalSidebarReadVersions(null)).toBeUndefined()
    expect(parseMinimalSidebarReadLedger([])).toEqual({})
    expect(parseMinimalSidebarReadLedger(malformed)).toEqual({
      'bot-home:local\u0000home': {
        stopped: true,
        paneKey: 'chat:home',
        retiredPaneKeys: ['old'],
        versions: {
          turn: { at: 9, unread: false, paneKey: 'chat:home', startedAt: 3, manuallyRead: true },
          'item:ok': { at: 12, unread: true }
        }
      }
    })
    const archived = { ...reply(20), kind: 'closed_session', settledState: 'settled' } as const
    const muted = { ...reply(20), suppressReadLedger: true }
    const live = { ...reply(20), status: 'needs_you' } as const
    const ledger = observeMinimalSidebarRows({}, [archived, muted])
    expect(ledger).toEqual({})
    expect(projectMinimalSidebarReadState(archived, ledger)).toBe(archived)
    expect(projectMinimalSidebarReadState(muted, ledger)).toBe(muted)
    expect(projectMinimalSidebarReadState(live, ledger)).toBe(live)
    const coveredBaseline = observeMinimalSidebarRows({}, [reply(20)], { [session.id]: 20 })
    expect(projectMinimalSidebarReadState(session, coveredBaseline).status).toBe('idle')
    const newerThanLegacy = observeMinimalSidebarRows({}, [reply(20)], { [session.id]: 1 })
    expect(projectMinimalSidebarReadState(session, newerThanLegacy).status).toBe('done_unread')
  })

  it('compares legacyViewedAt against completion timestamp during v3 to v4 migration', () => {
    const completed = { ...reply(2000, true), lastActivityAt: 2000 }
    const newerTurnLedger = observeMinimalSidebarRows({}, [completed], { [session.id]: 1000 })
    expect(projectMinimalSidebarReadState(completed, newerTurnLedger)).toMatchObject({
      status: 'done_unread',
      unread: true,
      settledState: 'unread'
    })
    expect(newerTurnLedger[session.id]?.versions.turn?.unread).toBe(true)

    const coveredTurnLedger = observeMinimalSidebarRows({}, [completed], { [session.id]: 2500 })
    expect(projectMinimalSidebarReadState(completed, coveredTurnLedger)).toMatchObject({
      status: 'idle',
      unread: false,
      canMarkUnread: true
    })
    expect(coveredTurnLedger[session.id]?.versions.turn?.unread).toBe(false)

    // BotItem completion uses item wall-clock lastActivityAt rather than small event sequence ids.
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Only uid and lastActivityAt are read from attributedItems.
    const attributedItems = [
      { uid: 'A', lastActivityAt: 2000, unread: true }
    ] as unknown as MinimalSidebarAttributedItem[]
    const itemRow: MinimalSidebarRow = {
      ...session,
      lastActivityAt: 2000,
      attributedItems,
      completionEvidence: [{ source: 'item:A', at: 16, unread: true }]
    }
    expect(
      projectMinimalSidebarReadState(
        itemRow,
        observeMinimalSidebarRows({}, [itemRow], { [session.id]: 1000 })
      ).status
    ).toBe('done_unread')
    expect(
      projectMinimalSidebarReadState(
        itemRow,
        observeMinimalSidebarRows({}, [itemRow], { [session.id]: 2500 })
      ).status
    ).toBe('idle')
  })
})
