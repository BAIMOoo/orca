import {
  observeMinimalSidebarRows,
  projectMinimalSidebarReadState
} from './minimal-sidebar-read-ledger'
import type { MinimalSidebarRow } from './minimal-sidebar-types'
// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MINIMAL_SIDEBAR_PREFS_KEY,
  MINIMAL_SIDEBAR_PREFS_PERSIST_DEBOUNCE_MS,
  MINIMAL_SIDEBAR_VIEW_KEY,
  clearMinimalSidebarDeviceAlias,
  flushMinimalSidebarPrefsPersist,
  forgetMinimalSidebarSession,
  hideMinimalSidebarDevice,
  markMinimalSidebarRowUnsettled,
  readMinimalSidebarEnabled,
  readMinimalSidebarPrefs,
  recordMinimalSidebarClosedSessions,
  removeMinimalSidebarClosedSessions,
  resetMinimalSidebarPrefsForTest,
  restoreMinimalSidebarRowSettlement,
  resurfaceMinimalSidebarRows,
  selectMinimalSidebarDevice,
  setMinimalSidebarBotOpen,
  setMinimalSidebarDeviceAlias,
  setMinimalSidebarEnabled,
  setMinimalSidebarProjectCollapsed,
  setMinimalSidebarView,
  settleMinimalSidebarRow,
  syncMinimalSidebarOpenSettledKeys,
  toggleMinimalSidebarBotFold,
  toggleMinimalSidebarFuseProjectBots,
  toggleMinimalSidebarProjectFold,
  toggleMinimalSidebarSectionFold,
  unhideMinimalSidebarDevice,
  useMinimalSidebarPrefs
} from './minimal-sidebar-prefs'

describe('minimal-sidebar-prefs (v4 schema, fusion toggle, closed sessions, device governance)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
  })

  it('survives blocked localStorage reads and writes with in-memory state', () => {
    const getItem = vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    const setItem = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })

    try {
      setMinimalSidebarEnabled(true)
      setMinimalSidebarView('bots')
      flushMinimalSidebarPrefsPersist()
      expect(readMinimalSidebarEnabled()).toBe(true)
      expect(readMinimalSidebarPrefs().view).toBe('bots')
    } finally {
      getItem.mockRestore()
      setItem.mockRestore()
    }
  })

  it('falls back cleanly when stored prefs JSON or device scope is invalid', () => {
    window.localStorage.setItem(MINIMAL_SIDEBAR_PREFS_KEY, '{not-json')
    resetMinimalSidebarPrefsForTest()
    expect(readMinimalSidebarPrefs().view).toBe('status')
    expect(readMinimalSidebarPrefs().activeDevice).toBe('all')
    expect(readMinimalSidebarPrefs().fuseProjectBots).toBe(true)

    window.localStorage.setItem(
      MINIMAL_SIDEBAR_PREFS_KEY,
      JSON.stringify({ view: 'bots', activeDevice: 'bogus-host', fuseProjectBots: false })
    )
    resetMinimalSidebarPrefsForTest()
    const prefs = readMinimalSidebarPrefs()
    expect(prefs.view).toBe('bots')
    expect(prefs.activeDevice).toBe('all')
    expect(prefs.fuseProjectBots).toBe(false)
  })

  it('migrates legacy folds and round-trips explicitly saved drawer and fusion prefs', () => {
    window.localStorage.setItem(
      MINIMAL_SIDEBAR_PREFS_KEY,
      JSON.stringify({
        view: 'status',
        onlyAttention: false,
        showTempWorktrees: true,
        activeDevice: 'local',
        folds: {
          needs: true,
          done: true,
          working: true,
          archive: true,
          openBotKeys: { 'local\u0000bot-1': true },
          hasExplicitBotFolds: true
        }
      })
    )
    resetMinimalSidebarPrefsForTest()
    const migrated = readMinimalSidebarPrefs()
    expect(migrated.version).toBe(4)
    expect(migrated.fuseProjectBots).toBe(true)
    expect(migrated.folds.archive).toBe(false)
    expect(migrated.folds.settledBotChats).toBe(false)
    expect(migrated.folds.inactiveBots).toBe(false)
    expect(migrated.folds.openBotKeys['local\u0000bot-1']).toBe(true)

    // Explicitly toggling drawers and fusion in v3 persists across reloads.
    toggleMinimalSidebarSectionFold('archive')
    toggleMinimalSidebarSectionFold('settledBotChats')
    toggleMinimalSidebarSectionFold('inactiveBots')
    toggleMinimalSidebarFuseProjectBots()
    flushMinimalSidebarPrefsPersist()
    resetMinimalSidebarPrefsForTest()
    const reloaded = readMinimalSidebarPrefs()
    expect(reloaded.folds.archive).toBe(true)
    expect(reloaded.folds.settledBotChats).toBe(true)
    expect(reloaded.folds.inactiveBots).toBe(true)
    expect(reloaded.fuseProjectBots).toBe(false)
  })

  it('persists project folds, host-qualified bot folds, device aliases, and hidden/unhidden hosts', () => {
    toggleMinimalSidebarProjectFold('repo:local\u0000orca')
    expect(readMinimalSidebarPrefs().folds.collapsedProjectKeys['repo:local\u0000orca']).toBe(true)
    setMinimalSidebarProjectCollapsed('repo:local\u0000orca', false)
    expect(readMinimalSidebarPrefs().folds.collapsedProjectKeys['repo:local\u0000orca']).toBe(false)

    const defaultBotKey = 'local\u0000bot-1'
    const remoteBotKey = 'runtime:mac-mini\u0000bot-1'
    setMinimalSidebarBotOpen(remoteBotKey, true, defaultBotKey)
    expect(readMinimalSidebarPrefs().folds.openBotKeys[defaultBotKey]).toBe(true)
    expect(readMinimalSidebarPrefs().folds.openBotKeys[remoteBotKey]).toBe(true)
    toggleMinimalSidebarBotFold(defaultBotKey, true, defaultBotKey)
    expect(readMinimalSidebarPrefs().folds.openBotKeys[defaultBotKey]).toBe(false)

    // Device alias & hidden/unhidden governance (Invariant 5).
    setMinimalSidebarDeviceAlias('local', 'SIH-D-2114')
    expect(readMinimalSidebarPrefs().deviceAliases.local).toBe('SIH-D-2114')
    clearMinimalSidebarDeviceAlias('local')
    expect(readMinimalSidebarPrefs().deviceAliases.local).toBeUndefined()

    selectMinimalSidebarDevice('ssh:git-kk')
    hideMinimalSidebarDevice('ssh:git-kk')
    expect(readMinimalSidebarPrefs().activeDevice).toBe('all')
    flushMinimalSidebarPrefsPersist()
    resetMinimalSidebarPrefsForTest()
    expect(readMinimalSidebarPrefs().hiddenHostIds).toEqual(['ssh:git-kk'])

    unhideMinimalSidebarDevice('ssh:git-kk')
    expect(readMinimalSidebarPrefs().hiddenHostIds).not.toContain('ssh:git-kk')
    expect(readMinimalSidebarPrefs().unhiddenHostIds).toContain('ssh:git-kk')

    // Local host can never be hidden.
    hideMinimalSidebarDevice('local')
    expect(readMinimalSidebarPrefs().hiddenHostIds).not.toContain('local')
  })

  it('tracks unsettledRows, settledRows, rollback, resurface, and closedSessions with LRU caps', () => {
    markMinimalSidebarRowUnsettled('row-1', 1_000)
    expect(readMinimalSidebarPrefs().unsettledRows['row-1']).toBe(1_000)
    expect(readMinimalSidebarPrefs().settledRows['row-1']).toBeUndefined()

    restoreMinimalSidebarRowSettlement('row-1', { unsettledAt: undefined, settledAt: 900 })
    expect(readMinimalSidebarPrefs().unsettledRows['row-1']).toBeUndefined()
    expect(readMinimalSidebarPrefs().settledRows['row-1']).toBe(900)

    settleMinimalSidebarRow('row-1', 2_000)
    expect(readMinimalSidebarPrefs().settledRows['row-1']).toBe(2_000)

    for (let index = 1; index <= 200 + 5; index += 1) {
      settleMinimalSidebarRow(`lru-${index}`, index * 10)
    }
    expect(Object.keys(readMinimalSidebarPrefs().settledRows)).toHaveLength(200)

    // A5: Active unsettledRows are EXEMPT from the 200-entry LRU eviction across writes and reload.
    for (let index = 1; index <= 200 + 10; index += 1) {
      markMinimalSidebarRowUnsettled(`active-${index}`, index * 10)
    }
    expect(Object.keys(readMinimalSidebarPrefs().unsettledRows)).toHaveLength(200 + 10)
    expect(readMinimalSidebarPrefs().unsettledRows['active-1']).toBe(10)
    flushMinimalSidebarPrefsPersist()
    resetMinimalSidebarPrefsForTest()
    expect(Object.keys(readMinimalSidebarPrefs().unsettledRows)).toHaveLength(200 + 10)
    expect(readMinimalSidebarPrefs().unsettledRows['active-1']).toBe(10)

    // Closed sessions cap & forget.
    const batch = Array.from({ length: 105 }, (_, index) => {
      const id = `s-${index + 1}`
      return [
        `session:local\u0000${id}`,
        {
          sessionId: id,
          workspaceId: 'repo::main',
          hostId: 'local' as const,
          projectKey: 'repo:local\u0000r1',
          projectName: 'orca',
          title: `Session ${index + 1}`,
          path: '/orca',
          closedAt: (index + 1) * 10
        }
      ] as const
    })
    recordMinimalSidebarClosedSessions(batch)
    expect(Object.keys(readMinimalSidebarPrefs().closedSessions)).toHaveLength(100)
    removeMinimalSidebarClosedSessions([`session:local\u0000s-105`])
    expect(readMinimalSidebarPrefs().closedSessions[`session:local\u0000s-105`]).toBeUndefined()

    markMinimalSidebarRowUnsettled('session:local\u0000s-10', 5_000)
    forgetMinimalSidebarSession('session:local\u0000s-10', 'session:local\u0000s-10')
    expect(readMinimalSidebarPrefs().unsettledRows['session:local\u0000s-10']).toBeUndefined()
    expect(readMinimalSidebarPrefs().closedSessions['session:local\u0000s-10']).toBeUndefined()

    // Resurface evicts settledRows and promotes active rows.
    settleMinimalSidebarRow('resurface-target', 5_000)
    resurfaceMinimalSidebarRows(
      [{ key: 'resurface-target', timestamp: 6_000, promoteToUnsettled: true }],
      50_000
    )
    expect(readMinimalSidebarPrefs().settledRows['resurface-target']).toBeUndefined()
    expect(readMinimalSidebarPrefs().unsettledRows['resurface-target']).toBe(50_000)
  })

  it('B27: cold reload round-trip preserves still-open settled tab exempt from 200-entry historical LRU cap', () => {
    const openTabKey = 'tab:local\u0000wt-1\u0000t-open\u0000t-open:main'
    const openSet = new Set([openTabKey])
    settleMinimalSidebarRow(openTabKey, 10, openSet)
    for (let i = 0; i < 200; i += 1) {
      settleMinimalSidebarRow(`chat:local:bot:hist-${i}`, 1_000 + i, openSet)
    }

    const beforeReload = readMinimalSidebarPrefs()
    expect(Object.keys(beforeReload.settledRows)).toHaveLength(201)
    expect(beforeReload.settledRows[openTabKey]).toBe(10)
    expect(beforeReload.openSettledKeys).toContain(openTabKey)

    // Cold reload via real codec JSON round-trip must preserve the open settled tab!
    flushMinimalSidebarPrefsPersist()
    resetMinimalSidebarPrefsForTest()
    const reloaded = readMinimalSidebarPrefs()
    expect(Object.keys(reloaded.settledRows)).toHaveLength(201)
    expect(reloaded.settledRows[openTabKey]).toBe(10)
    expect(reloaded.openSettledKeys).toContain(openTabKey)

    // Closing the tab migrates it out of openSettledKeys so it no longer bypasses the 200-entry cap.
    syncMinimalSidebarOpenSettledKeys(new Set())
    expect(readMinimalSidebarPrefs().openSettledKeys).toEqual([])
    expect(readMinimalSidebarPrefs().settledRows[openTabKey]).toBeUndefined()

    // Closing a session via recordMinimalSidebarClosedSessions also removes its openSettledKeys entry.
    const sessionKey = 'session:local\u0000s-open'
    settleMinimalSidebarRow(sessionKey, 50, new Set([sessionKey]))
    expect(readMinimalSidebarPrefs().openSettledKeys).toContain(sessionKey)
    recordMinimalSidebarClosedSessions([
      [
        sessionKey,
        {
          sessionId: 's-open',
          workspaceId: 'w',
          hostId: 'local',
          projectKey: 'p',
          projectName: 'P',
          title: 'S',
          path: '/p',
          closedAt: 100
        }
      ]
    ])
    expect(readMinimalSidebarPrefs().openSettledKeys).not.toContain(sessionKey)
    expect(readMinimalSidebarPrefs().closedSessions[sessionKey]?.closedAt).toBe(100)
  })

  it('deferred_persist_and_pagehide_flush: defers view write off the click frame to orthogonal key with zero JSON.stringify and flushes on beforeunload, pagehide, and visibilitychange(hidden)', () => {
    vi.useFakeTimers()
    const setItemSpy = vi.spyOn(window.localStorage, 'setItem')
    const stringifySpy = vi.spyOn(JSON, 'stringify')

    // Synchronous view switch updates memory cache immediately with 0 localStorage.setItem and 0 JSON.stringify calls.
    setMinimalSidebarView('bots')
    expect(readMinimalSidebarPrefs().view).toBe('bots')
    expect(setItemSpy).not.toHaveBeenCalled()
    expect(stringifySpy).not.toHaveBeenCalled()

    // Rapid consecutive view updates coalesce into a single debounced write to MINIMAL_SIDEBAR_VIEW_KEY.
    setMinimalSidebarView('working')
    expect(readMinimalSidebarPrefs().view).toBe('working')
    expect(setItemSpy).not.toHaveBeenCalled()
    expect(stringifySpy).not.toHaveBeenCalled()

    vi.advanceTimersByTime(MINIMAL_SIDEBAR_PREFS_PERSIST_DEBOUNCE_MS - 1)
    expect(setItemSpy).not.toHaveBeenCalled()
    vi.advanceTimersByTime(300)
    expect(setItemSpy).toHaveBeenCalledTimes(1)
    expect(setItemSpy).toHaveBeenCalledWith(MINIMAL_SIDEBAR_VIEW_KEY, 'working')
    expect(stringifySpy).not.toHaveBeenCalled()
    expect(window.localStorage.getItem(MINIMAL_SIDEBAR_VIEW_KEY)).toBe('working')
    expect(window.localStorage.getItem(MINIMAL_SIDEBAR_PREFS_KEY)).toBeNull()

    // beforeunload flushes dirty view synchronously before the debounce expires.
    setItemSpy.mockClear()
    setMinimalSidebarView('status')
    expect(setItemSpy).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('beforeunload'))
    expect(setItemSpy).toHaveBeenCalledTimes(1)
    expect(setItemSpy).toHaveBeenCalledWith(MINIMAL_SIDEBAR_VIEW_KEY, 'status')
    expect(window.localStorage.getItem(MINIMAL_SIDEBAR_VIEW_KEY)).toBe('status')
    // Advancing past debounce after flush must not double-write.
    vi.advanceTimersByTime(MINIMAL_SIDEBAR_PREFS_PERSIST_DEBOUNCE_MS + 300)
    expect(setItemSpy).toHaveBeenCalledTimes(1)

    // pagehide flushes dirty view synchronously.
    setItemSpy.mockClear()
    setMinimalSidebarView('bots')
    window.dispatchEvent(new Event('pagehide'))
    expect(setItemSpy).toHaveBeenCalledTimes(1)
    expect(window.localStorage.getItem(MINIMAL_SIDEBAR_VIEW_KEY)).toBe('bots')

    // visibilitychange to hidden flushes dirty view synchronously.
    setItemSpy.mockClear()
    setMinimalSidebarView('working')
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden'
    })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(setItemSpy).toHaveBeenCalledTimes(1)
    expect(window.localStorage.getItem(MINIMAL_SIDEBAR_VIEW_KEY)).toBe('working')
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible'
    })

    // resetMinimalSidebarPrefsForTest cancels pending view timer and never writes dirty state.
    setItemSpy.mockClear()
    setMinimalSidebarView('status')
    resetMinimalSidebarPrefsForTest()
    vi.advanceTimersByTime(MINIMAL_SIDEBAR_PREFS_PERSIST_DEBOUNCE_MS + 300)
    expect(setItemSpy).not.toHaveBeenCalled()
    expect(window.localStorage.getItem(MINIMAL_SIDEBAR_VIEW_KEY)).toBe('working')
    expect(readMinimalSidebarPrefs().view).toBe('working')
  })

  it('b1_orthogonal_view_and_prefs_survive_pagehide_race: preserves both view and archive fold across concurrent multi-window pagehide flushes in either order', () => {
    vi.useFakeTimers()

    // Order 1 (sol R2 race): Window A flushes view='bots' to VIEW_KEY while Window B is blocked
    // and toggles archive + triggers pagehide flush BEFORE receiving A's storage event.
    const hookA = renderHook(() => useMinimalSidebarPrefs())
    try {
      expect(hookA.result.current.view).toBe('status')
      expect(hookA.result.current.folds.archive).toBe(false)

      window.localStorage.setItem(MINIMAL_SIDEBAR_VIEW_KEY, 'bots')
      act(() => {
        toggleMinimalSidebarSectionFold('archive')
        window.dispatchEvent(new Event('pagehide'))
      })
      expect(window.localStorage.getItem(MINIMAL_SIDEBAR_VIEW_KEY)).toBe('bots')
      expect(
        JSON.parse(window.localStorage.getItem(MINIMAL_SIDEBAR_PREFS_KEY) ?? '{}').folds.archive
      ).toBe(true)

      // Late delivery of Window A's view storage event converges Window B cleanly.
      act(() => {
        window.dispatchEvent(
          new StorageEvent('storage', { key: MINIMAL_SIDEBAR_VIEW_KEY, newValue: 'bots' })
        )
      })
      expect(hookA.result.current.view).toBe('bots')
      expect(hookA.result.current.folds.archive).toBe(true)

      resetMinimalSidebarPrefsForTest()
      expect(readMinimalSidebarPrefs().view).toBe('bots')
      expect(readMinimalSidebarPrefs().folds.archive).toBe(true)
    } finally {
      hookA.unmount()
    }

    // Order 2 (reverse race): Window B switches to view='working' (pending 120ms debounce, 0 writes),
    // Window A synchronously persists archive=true to PREFS_KEY, then Window B triggers pagehide
    // flush BEFORE receiving Window A's storage event.
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
    const hookB = renderHook(() => useMinimalSidebarPrefs())
    try {
      const setItemSpy = vi.spyOn(window.localStorage, 'setItem')
      act(() => {
        setMinimalSidebarView('working')
      })
      expect(setItemSpy).not.toHaveBeenCalled()
      setItemSpy.mockRestore()

      const remotePrefsJson = JSON.stringify({
        ...readMinimalSidebarPrefs(),
        view: 'status',
        folds: { ...readMinimalSidebarPrefs().folds, archive: true }
      })
      window.localStorage.setItem(MINIMAL_SIDEBAR_PREFS_KEY, remotePrefsJson)

      act(() => {
        window.dispatchEvent(new Event('pagehide'))
      })
      expect(window.localStorage.getItem(MINIMAL_SIDEBAR_VIEW_KEY)).toBe('working')
      expect(
        JSON.parse(window.localStorage.getItem(MINIMAL_SIDEBAR_PREFS_KEY) ?? '{}').folds.archive
      ).toBe(true)

      // Late PREFS_KEY storage event from Window A must keep Window B's persisted view='working'.
      act(() => {
        window.dispatchEvent(
          new StorageEvent('storage', {
            key: MINIMAL_SIDEBAR_PREFS_KEY,
            newValue: remotePrefsJson
          })
        )
      })
      expect(hookB.result.current.view).toBe('working')
      expect(hookB.result.current.folds.archive).toBe(true)

      // In-flight pending view also survives a remote PREFS_KEY storage event before debounce flush.
      act(() => {
        setMinimalSidebarView('bots')
      })
      const remoteCollapsedJson = JSON.stringify({
        ...readMinimalSidebarPrefs(),
        view: 'status',
        folds: { ...readMinimalSidebarPrefs().folds, archive: false }
      })
      window.localStorage.setItem(MINIMAL_SIDEBAR_PREFS_KEY, remoteCollapsedJson)
      act(() => {
        window.dispatchEvent(
          new StorageEvent('storage', {
            key: MINIMAL_SIDEBAR_PREFS_KEY,
            newValue: remoteCollapsedJson
          })
        )
      })
      expect(hookB.result.current.view).toBe('bots')
      expect(hookB.result.current.folds.archive).toBe(false)
      vi.advanceTimersByTime(MINIMAL_SIDEBAR_PREFS_PERSIST_DEBOUNCE_MS)

      resetMinimalSidebarPrefsForTest()
      expect(readMinimalSidebarPrefs().view).toBe('bots')
      expect(readMinimalSidebarPrefs().folds.archive).toBe(false)
    } finally {
      hookB.unmount()
    }
  })

  it('storage_event_without_pending_adopts_remote: adopts remote prefs and view snapshots directly when no local edits are pending', () => {
    vi.useFakeTimers()
    const { result, unmount } = renderHook(() => useMinimalSidebarPrefs())

    try {
      const setItemSpy = vi.spyOn(window.localStorage, 'setItem')
      const remoteSnapshot = JSON.stringify({
        ...readMinimalSidebarPrefs(),
        view: 'bots',
        folds: { ...readMinimalSidebarPrefs().folds, archive: true }
      })
      window.localStorage.setItem(MINIMAL_SIDEBAR_PREFS_KEY, remoteSnapshot)
      setItemSpy.mockClear()

      act(() => {
        window.dispatchEvent(
          new StorageEvent('storage', {
            key: MINIMAL_SIDEBAR_PREFS_KEY,
            newValue: remoteSnapshot
          })
        )
      })

      expect(result.current.view).toBe('bots')
      expect(result.current.folds.archive).toBe(true)

      window.localStorage.setItem(MINIMAL_SIDEBAR_VIEW_KEY, 'working')
      setItemSpy.mockClear()
      act(() => {
        window.dispatchEvent(
          new StorageEvent('storage', {
            key: MINIMAL_SIDEBAR_VIEW_KEY,
            newValue: 'working'
          })
        )
      })
      expect(result.current.view).toBe('working')
      expect(result.current.folds.archive).toBe(true)
      vi.advanceTimersByTime(MINIMAL_SIDEBAR_PREFS_PERSIST_DEBOUNCE_MS + 100)
      expect(setItemSpy).not.toHaveBeenCalled()
    } finally {
      unmount()
    }
  })
})

it('baselines viewed and historical v3 completions while preserving genuine unread and archived rows', () => {
  const viewed = 'session:local\u0000viewed'
  const newerAfterView = 'session:local\u0000newer-after-view'
  const coveredView = 'session:local\u0000covered-view'
  const archived = 'session:local\u0000archived'
  window.localStorage.setItem(
    MINIMAL_SIDEBAR_PREFS_KEY,
    JSON.stringify({
      version: 3,
      unsettledRows: { [viewed]: 70, [newerAfterView]: 1000, [coveredView]: 2500 },
      settledRows: { [archived]: 80 }
    })
  )
  resetMinimalSidebarPrefsForTest()
  const prefs = readMinimalSidebarPrefs()
  const makeRow = (id: string, at: number, unread: boolean): MinimalSidebarRow => ({
    id: `session:local\u0000${id}`,
    kind: 'session',
    botKey: null,
    botName: null,
    hostId: 'local',
    hostLabel: 'Local',
    title: id,
    summary: '',
    repoName: '',
    branch: '',
    path: '',
    selected: false,
    status: 'done_unread',
    unread,
    lastActivityAt: at,
    completionEvidence: [{ source: 'turn', at, unread }],
    target: {
      kind: 'session',
      hostId: 'local',
      worktreeId: 'project',
      tabId: id,
      paneKey: id,
      sessionId: id,
      isStructuredChat: true
    }
  })
  const rows = [
    makeRow('active', 50, true),
    makeRow('viewed', 50, true),
    makeRow('history', 50, false),
    makeRow('newer-after-view', 2000, true),
    makeRow('covered-view', 2000, true)
  ]
  const ledger = observeMinimalSidebarRows(prefs.readLedger ?? {}, rows, prefs.legacyViewedRows)
  expect(prefs.version).toBe(4)
  expect(prefs.settledRows[archived]).toBe(80)
  expect(prefs.legacyViewedRows).toEqual({
    [viewed]: 70,
    [newerAfterView]: 1000,
    [coveredView]: 2500
  })
  expect(rows.map((row) => projectMinimalSidebarReadState(row, ledger).status)).toEqual([
    'done_unread',
    'idle',
    'idle',
    'done_unread',
    'idle'
  ])
  expect(ledger[newerAfterView]?.versions.turn?.unread).toBe(true)
  expect(ledger[coveredView]?.versions.turn?.unread).toBe(false)
})
