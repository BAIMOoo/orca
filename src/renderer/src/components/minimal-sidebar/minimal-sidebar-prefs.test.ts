// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MINIMAL_SIDEBAR_ENABLED_KEY,
  MINIMAL_SIDEBAR_PREFS_KEY,
  readMinimalSidebarEnabled,
  readMinimalSidebarPrefs,
  resetMinimalSidebarPrefsForTest,
  selectMinimalSidebarDevice,
  setMinimalSidebarEnabled,
  setMinimalSidebarView,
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

  it('persists section folds, temp worktrees toggle, and host-qualified bot folds', () => {
    expect(readMinimalSidebarPrefs().folds.working).toBe(false)
    expect(readMinimalSidebarPrefs().showTempWorktrees).toBe(false)

    toggleMinimalSidebarSectionFold('working')
    toggleMinimalSidebarTempWorktrees()
    expect(readMinimalSidebarPrefs().folds.working).toBe(true)
    expect(readMinimalSidebarPrefs().showTempWorktrees).toBe(true)

    const defaultBotKey = 'local\u0000bot-1'
    const remoteBotKey = 'runtime:mac-mini\u0000bot-1'
    toggleMinimalSidebarBotFold(remoteBotKey, false, defaultBotKey)
    const afterOpen = readMinimalSidebarPrefs().folds
    expect(afterOpen.hasExplicitBotFolds).toBe(true)
    expect(afterOpen.openBotKeys[defaultBotKey]).toBe(true)
    expect(afterOpen.openBotKeys[remoteBotKey]).toBe(true)

    toggleMinimalSidebarBotFold(defaultBotKey, true, defaultBotKey)
    const afterClose = readMinimalSidebarPrefs().folds
    expect(afterClose.openBotKeys[defaultBotKey]).toBe(false)
    expect(afterClose.openBotKeys[remoteBotKey]).toBe(true)
  })
})
