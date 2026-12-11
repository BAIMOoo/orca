// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS,
  MINIMAL_SIDEBAR_ENABLED_KEY,
  MINIMAL_SIDEBAR_PREFS_KEY,
  MINIMAL_SIDEBAR_PREFS_VERSION,
  markMinimalSidebarRowUnsettled,
  readMinimalSidebarEnabled,
  readMinimalSidebarPrefs,
  resetMinimalSidebarPrefsForTest,
  resurfaceMinimalSidebarRows,
  selectMinimalSidebarDevice,
  setMinimalSidebarBotOpen,
  setMinimalSidebarEnabled,
  setMinimalSidebarView,
  settleMinimalSidebarRow,
  toggleMinimalSidebarBotFold,
  toggleMinimalSidebarEnabled,
  toggleMinimalSidebarOnlyAttention,
  toggleMinimalSidebarSectionFold,
  toggleMinimalSidebarTempWorktrees
} from './minimal-sidebar-prefs'

describe('minimal-sidebar-prefs', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
  })

  it('defaults enabled to false and persists under orca.minimalSidebar.enabled (Invariant 1)', () => {
    expect(readMinimalSidebarEnabled()).toBe(false)

    setMinimalSidebarEnabled(true)
    expect(readMinimalSidebarEnabled()).toBe(true)
    expect(window.localStorage.getItem(MINIMAL_SIDEBAR_ENABLED_KEY)).toBe('true')

    toggleMinimalSidebarEnabled()
    expect(readMinimalSidebarEnabled()).toBe(false)
    expect(window.localStorage.getItem(MINIMAL_SIDEBAR_ENABLED_KEY)).toBe('false')
  })

  it('survives blocked localStorage reads and writes with in-memory state', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError')
    })

    expect(readMinimalSidebarEnabled()).toBe(false)
    setMinimalSidebarEnabled(true)
    expect(readMinimalSidebarEnabled()).toBe(true)

    setMinimalSidebarView('bots')
    expect(readMinimalSidebarPrefs().view).toBe('bots')
  })

  it('falls back cleanly when stored prefs JSON or device scope is invalid', () => {
    window.localStorage.setItem(MINIMAL_SIDEBAR_PREFS_KEY, '{not-json')
    resetMinimalSidebarPrefsForTest()
    expect(readMinimalSidebarPrefs().view).toBe('status')
    expect(readMinimalSidebarPrefs().activeDevice).toBe('all')

    window.localStorage.setItem(
      MINIMAL_SIDEBAR_PREFS_KEY,
      JSON.stringify({ view: 'bots', activeDevice: 'bogus-host', showTempWorktrees: true })
    )
    resetMinimalSidebarPrefsForTest()
    const prefs = readMinimalSidebarPrefs()
    expect(prefs.view).toBe('bots')
    expect(prefs.activeDevice).toBe('all')
    expect(prefs.showTempWorktrees).toBe(true)
  })

  it('defaults bottom drawers collapsed and migrates v1 archive=true prefs cleanly to v2', () => {
    expect(readMinimalSidebarPrefs().folds.archive).toBe(false)
    expect(readMinimalSidebarPrefs().folds.inactiveBots).toBe(false)

    // v1 stored prefs had archive: true by default and no version field.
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
    expect(migrated.version).toBe(MINIMAL_SIDEBAR_PREFS_VERSION)
    expect(migrated.folds.archive).toBe(false)
    expect(migrated.folds.inactiveBots).toBe(false)
    expect(migrated.folds.working).toBe(true)
    expect(migrated.folds.openBotKeys['local\u0000bot-1']).toBe(true)

    // Explicitly toggling drawers in v2 persists across reloads.
    toggleMinimalSidebarSectionFold('archive')
    toggleMinimalSidebarSectionFold('inactiveBots')
    resetMinimalSidebarPrefsForTest()
    const reloaded = readMinimalSidebarPrefs()
    expect(reloaded.folds.archive).toBe(true)
    expect(reloaded.folds.inactiveBots).toBe(true)
  })

  it('switches device in one click and returns to all on repeat click while preserving view state (Invariant 5)', () => {
    setMinimalSidebarView('bots')
    toggleMinimalSidebarOnlyAttention()

    selectMinimalSidebarDevice('runtime:mac-mini')
    expect(readMinimalSidebarPrefs().activeDevice).toBe('runtime:mac-mini')
    expect(readMinimalSidebarPrefs().view).toBe('bots')
    expect(readMinimalSidebarPrefs().onlyAttention).toBe(true)

    selectMinimalSidebarDevice('runtime:mac-mini')
    expect(readMinimalSidebarPrefs().activeDevice).toBe('all')

    selectMinimalSidebarDevice('local')
    expect(readMinimalSidebarPrefs().activeDevice).toBe('local')
    setMinimalSidebarView('status')
    expect(readMinimalSidebarPrefs().activeDevice).toBe('local')
  })

  it('persists section folds, temp worktrees toggle, and host-qualified bot folds without closing on setBotOpen(true)', () => {
    expect(readMinimalSidebarPrefs().folds.working).toBe(false)
    expect(readMinimalSidebarPrefs().showTempWorktrees).toBe(false)

    toggleMinimalSidebarSectionFold('working')
    toggleMinimalSidebarTempWorktrees()
    expect(readMinimalSidebarPrefs().folds.working).toBe(true)
    expect(readMinimalSidebarPrefs().showTempWorktrees).toBe(true)

    const defaultBotKey = 'local\u0000bot-1'
    const remoteBotKey = 'runtime:mac-mini\u0000bot-1'
    setMinimalSidebarBotOpen(remoteBotKey, true, defaultBotKey)
    const afterOpen = readMinimalSidebarPrefs().folds
    expect(afterOpen.hasExplicitBotFolds).toBe(true)
    expect(afterOpen.openBotKeys[defaultBotKey]).toBe(true)
    expect(afterOpen.openBotKeys[remoteBotKey]).toBe(true)

    // Calling setMinimalSidebarBotOpen(..., true) on an already-open bot keeps it open.
    setMinimalSidebarBotOpen(remoteBotKey, true, defaultBotKey)
    expect(readMinimalSidebarPrefs().folds.openBotKeys[remoteBotKey]).toBe(true)

    toggleMinimalSidebarBotFold(defaultBotKey, true, defaultBotKey)
    const afterClose = readMinimalSidebarPrefs().folds
    expect(afterClose.openBotKeys[defaultBotKey]).toBe(false)
    expect(afterClose.openBotKeys[remoteBotKey]).toBe(true)
  })

  it('tracks unsettledRows and settledRows mutually exclusively with an LRU cap of 200 entries', () => {
    markMinimalSidebarRowUnsettled('row-1', 1_000)
    expect(readMinimalSidebarPrefs().unsettledRows['row-1']).toBe(1_000)
    expect(readMinimalSidebarPrefs().settledRows['row-1']).toBeUndefined()

    settleMinimalSidebarRow('row-1', 2_000)
    expect(readMinimalSidebarPrefs().unsettledRows['row-1']).toBeUndefined()
    expect(readMinimalSidebarPrefs().settledRows['row-1']).toBe(2_000)

    markMinimalSidebarRowUnsettled('row-1', 3_000)
    expect(readMinimalSidebarPrefs().unsettledRows['row-1']).toBe(3_000)
    expect(readMinimalSidebarPrefs().settledRows['row-1']).toBeUndefined()

    // Exceeding 200 entries evicts the oldest timestamps.
    for (let index = 1; index <= MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS + 5; index += 1) {
      settleMinimalSidebarRow(`lru-${index}`, index * 10)
    }
    const settled = readMinimalSidebarPrefs().settledRows
    expect(Object.keys(settled)).toHaveLength(MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS)
    expect(settled['lru-1']).toBeUndefined()
    expect(settled['lru-5']).toBeUndefined()
    expect(settled[`lru-${MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS + 5}`]).toBe(
      (MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS + 5) * 10
    )

    // #4: resurfaceMinimalSidebarRows stamps fresh now for active rows (surviving 200-entry LRU) and only evicts settledRows for unread completions.
    for (let index = 1; index <= MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS; index += 1) {
      markMinimalSidebarRowUnsettled(`newer-${index}`, 10_000 + index)
    }
    settleMinimalSidebarRow('resurface-target', 5_000)
    settleMinimalSidebarRow('resurface-done-unread', 5_000)
    expect(readMinimalSidebarPrefs().settledRows['resurface-target']).toBe(5_000)
    expect(readMinimalSidebarPrefs().settledRows['resurface-done-unread']).toBe(5_000)
    resurfaceMinimalSidebarRows(
      [
        { key: 'resurface-target', timestamp: 6_000, promoteToUnsettled: true },
        { key: 'resurface-done-unread', timestamp: 6_000, promoteToUnsettled: false }
      ],
      50_000
    )
    const afterResurface = readMinimalSidebarPrefs()
    expect(afterResurface.settledRows['resurface-target']).toBeUndefined()
    expect(afterResurface.settledRows['resurface-done-unread']).toBeUndefined()
    expect(afterResurface.unsettledRows['resurface-target']).toBe(50_000)
    expect(afterResurface.unsettledRows['resurface-done-unread']).toBeUndefined()
    expect(Object.keys(afterResurface.unsettledRows)).toHaveLength(
      MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS
    )
    expect(afterResurface.unsettledRows['newer-1']).toBeUndefined()
  })
})
