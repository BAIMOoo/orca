// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_MINIMAL_SIDEBAR_CLOSED_SESSIONS,
  MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS,
  MINIMAL_SIDEBAR_ENABLED_KEY,
  MINIMAL_SIDEBAR_PREFS_KEY,
  MINIMAL_SIDEBAR_PREFS_VERSION,
  clearMinimalSidebarDeviceAlias,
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
  setMinimalSidebarFuseProjectBots,
  setMinimalSidebarProjectCollapsed,
  setMinimalSidebarView,
  settleMinimalSidebarRow,
  toggleMinimalSidebarBotFold,
  toggleMinimalSidebarEnabled,
  toggleMinimalSidebarFuseProjectBots,
  toggleMinimalSidebarProjectFold,
  toggleMinimalSidebarSectionFold,
  unhideMinimalSidebarDevice
} from './minimal-sidebar-prefs'

describe('minimal-sidebar-prefs (v3 schema, fusion toggle, closed sessions, device governance)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
  })

  it('defaults enabled to false and persists under orca.minimalSidebar.enabled', () => {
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

  it('defaults bottom drawers collapsed, defaults Mode C fusion on, and migrates v1/v2 prefs cleanly to v3', () => {
    const initial = readMinimalSidebarPrefs()
    expect(initial.version).toBe(MINIMAL_SIDEBAR_PREFS_VERSION)
    expect(initial.fuseProjectBots).toBe(true)
    expect(initial.folds.archive).toBe(false)
    expect(initial.folds.settledBotChats).toBe(false)
    expect(initial.folds.inactiveBots).toBe(false)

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
    resetMinimalSidebarPrefsForTest()
    const reloaded = readMinimalSidebarPrefs()
    expect(reloaded.folds.archive).toBe(true)
    expect(reloaded.folds.settledBotChats).toBe(true)
    expect(reloaded.folds.inactiveBots).toBe(true)
    expect(reloaded.fuseProjectBots).toBe(false)
  })

  it('switches device in one click and returns to all on repeat click while preserving view & fusion state', () => {
    setMinimalSidebarView('bots')
    setMinimalSidebarFuseProjectBots(false)

    selectMinimalSidebarDevice('runtime:mac-mini')
    expect(readMinimalSidebarPrefs().activeDevice).toBe('runtime:mac-mini')
    expect(readMinimalSidebarPrefs().view).toBe('bots')
    expect(readMinimalSidebarPrefs().fuseProjectBots).toBe(false)

    selectMinimalSidebarDevice('runtime:mac-mini')
    expect(readMinimalSidebarPrefs().activeDevice).toBe('all')

    selectMinimalSidebarDevice('local')
    expect(readMinimalSidebarPrefs().activeDevice).toBe('local')
    setMinimalSidebarView('status')
    expect(readMinimalSidebarPrefs().activeDevice).toBe('local')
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
    expect(readMinimalSidebarPrefs().hiddenHostIds).toContain('ssh:git-kk')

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

    for (let index = 1; index <= MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS + 5; index += 1) {
      settleMinimalSidebarRow(`lru-${index}`, index * 10)
    }
    expect(Object.keys(readMinimalSidebarPrefs().settledRows)).toHaveLength(
      MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS
    )

    // A5: Active unsettledRows are EXEMPT from the 200-entry LRU eviction across writes and reload.
    for (let index = 1; index <= MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS + 10; index += 1) {
      markMinimalSidebarRowUnsettled(`active-${index}`, index * 10)
    }
    expect(Object.keys(readMinimalSidebarPrefs().unsettledRows)).toHaveLength(
      MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS + 10
    )
    expect(readMinimalSidebarPrefs().unsettledRows['active-1']).toBe(10)
    resetMinimalSidebarPrefsForTest()
    expect(Object.keys(readMinimalSidebarPrefs().unsettledRows)).toHaveLength(
      MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS + 10
    )
    expect(readMinimalSidebarPrefs().unsettledRows['active-1']).toBe(10)

    // Closed sessions cap & forget.
    const batch = Array.from({ length: MAX_MINIMAL_SIDEBAR_CLOSED_SESSIONS + 5 }, (_, index) => {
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
    expect(Object.keys(readMinimalSidebarPrefs().closedSessions)).toHaveLength(
      MAX_MINIMAL_SIDEBAR_CLOSED_SESSIONS
    )
    removeMinimalSidebarClosedSessions([
      `session:local\u0000s-${MAX_MINIMAL_SIDEBAR_CLOSED_SESSIONS + 5}`
    ])
    expect(
      readMinimalSidebarPrefs().closedSessions[
        `session:local\u0000s-${MAX_MINIMAL_SIDEBAR_CLOSED_SESSIONS + 5}`
      ]
    ).toBeUndefined()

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

  it('B27: protects still-open settled tabs from 200-entry settledRows LRU eviction and cleans settledRows when tabs close', () => {
    const openKey = 'session:local\u0000keep-open-settled'
    const openSet = new Set([openKey])
    settleMinimalSidebarRow(openKey, 10, openSet)

    for (let i = 0; i < MAX_MINIMAL_SIDEBAR_SETTLEMENT_ROWS + 10; i += 1) {
      settleMinimalSidebarRow(`session:local\u0000other-${i}`, 1_000 + i, openSet)
    }
    expect(readMinimalSidebarPrefs().settledRows[openKey]).toBe(10)

    const closingKey = 'session:local\u0000closing-now'
    settleMinimalSidebarRow(closingKey, 5_000, new Set([openKey, closingKey]))
    expect(readMinimalSidebarPrefs().settledRows[closingKey]).toBe(5_000)
    recordMinimalSidebarClosedSessions([
      [
        closingKey,
        {
          sessionId: 'closing-now',
          workspaceId: 'w1',
          hostId: 'local',
          projectKey: 'p1',
          projectName: 'P1',
          title: 'Closed',
          path: '/p1',
          closedAt: 6_000
        }
      ]
    ])
    expect(readMinimalSidebarPrefs().settledRows[closingKey]).toBeUndefined()
    expect(readMinimalSidebarPrefs().closedSessions[closingKey]).toBeDefined()
  })
})
