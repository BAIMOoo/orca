// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  CustomFrontendActionResult,
  CustomFrontendPublicState
} from '../../../../../preload/api/app-api'
import { i18n } from '@/i18n/i18n'
import zhLocale from '@/i18n/locales/zh.json'
import { matchesSettingsSearch } from '../search/settings-search'
import {
  buildSettingsSearchResults,
  rankSettingsSearchResults
} from '../navigation/settings-search-results'
import { useSettingsNavigationMetadata } from '../navigation/useSettingsNavigationMetadata'
import {
  CUSTOM_FRONTEND_SETTING_ID,
  getAppearancePaneSearchEntries,
  getCustomFrontendEntries,
  recordCustomFrontendSupport,
  subscribeCustomFrontendSupport
} from './appearance-search'
import { CustomFrontendSetting } from './CustomFrontendSetting'

const { mockState } = vi.hoisted(() => ({
  mockState: {
    settingsSearchQuery: ''
  }
}))

vi.mock('@/store/retained-views/app-state-view', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    useAppStateValue: (selector: (state: typeof mockState) => unknown) => selector(mockState)
  }
})

function createState(
  overrides: Partial<CustomFrontendPublicState> = {}
): CustomFrontendPublicState {
  return {
    supported: true,
    mode: 'bundled',
    directory: null,
    updateAvailable: false,
    directoryMissing: false,
    lastErrorCode: null,
    epoch: 1,
    ...overrides
  }
}

type MockBridge = {
  getCustomFrontendState: ReturnType<typeof vi.fn<() => Promise<CustomFrontendPublicState>>>
  chooseCustomFrontendDirectory: ReturnType<typeof vi.fn<() => Promise<CustomFrontendActionResult>>>
  reloadCustomFrontend: ReturnType<typeof vi.fn<() => Promise<CustomFrontendActionResult>>>
  restoreBundledFrontend: ReturnType<typeof vi.fn<() => Promise<CustomFrontendActionResult>>>
  reportCustomFrontendReady: ReturnType<typeof vi.fn<() => void>>
  onCustomFrontendStateChanged: ReturnType<
    typeof vi.fn<(cb: (state: CustomFrontendPublicState) => void) => () => void>
  >
  unsubscribe: ReturnType<typeof vi.fn<() => void>>
  emitState: (state: CustomFrontendPublicState) => void
}

function installDesktopBridge(initialState: CustomFrontendPublicState): MockBridge {
  let listener: ((state: CustomFrontendPublicState) => void) | null = null
  let currentEpoch = initialState.epoch
  const unsubscribe = vi.fn<() => void>()
  const bridge: MockBridge = {
    getCustomFrontendState: vi.fn<() => Promise<CustomFrontendPublicState>>(() =>
      Promise.resolve(initialState)
    ),
    chooseCustomFrontendDirectory: vi.fn<() => Promise<CustomFrontendActionResult>>(() =>
      Promise.resolve({ ok: true, state: initialState })
    ),
    reloadCustomFrontend: vi.fn<() => Promise<CustomFrontendActionResult>>(() =>
      Promise.resolve({ ok: true, state: initialState })
    ),
    restoreBundledFrontend: vi.fn<() => Promise<CustomFrontendActionResult>>(() => {
      currentEpoch += 1
      return Promise.resolve({
        ok: true,
        state: createState({ mode: 'bundled', directory: null, epoch: currentEpoch })
      })
    }),
    reportCustomFrontendReady: vi.fn<() => void>(),
    onCustomFrontendStateChanged: vi.fn<
      (cb: (state: CustomFrontendPublicState) => void) => () => void
    >((cb) => {
      listener = cb
      return unsubscribe
    }),
    unsubscribe,
    emitState: (next) => {
      currentEpoch = Math.max(currentEpoch, next.epoch)
      listener?.(next)
    }
  }

  Object.defineProperty(window, 'api', {
    configurable: true,
    writable: true,
    value: {
      app: {
        getCustomFrontendState: bridge.getCustomFrontendState,
        chooseCustomFrontendDirectory: bridge.chooseCustomFrontendDirectory,
        reloadCustomFrontend: bridge.reloadCustomFrontend,
        restoreBundledFrontend: bridge.restoreBundledFrontend,
        reportCustomFrontendReady: bridge.reportCustomFrontendReady,
        onCustomFrontendStateChanged: bridge.onCustomFrontendStateChanged
      }
    }
  })

  return bridge
}

const originalWindowApiDescriptor = Object.getOwnPropertyDescriptor(window, 'api')

function clearWindowOverrides(): void {
  Reflect.deleteProperty(window, '__ORCA_WEB_CLIENT__')
  if (originalWindowApiDescriptor) {
    Object.defineProperty(window, 'api', originalWindowApiDescriptor)
  } else {
    Reflect.deleteProperty(window, 'api')
  }
}

beforeEach(() => {
  mockState.settingsSearchQuery = ''
  clearWindowOverrides()
})

afterEach(async () => {
  cleanup()
  clearWindowOverrides()
  vi.restoreAllMocks()
  if (i18n.language !== 'en') {
    await i18n.changeLanguage('en')
  }
})

describe('CustomFrontendSetting (desktop states)', () => {
  it('renders bundled state, prevents double-clicks while choosing, and invokes zero-arg bridge', async () => {
    const initial = createState({ mode: 'bundled' })
    const bridge = installDesktopBridge(initial)

    let resolveChoose!: (value: CustomFrontendActionResult) => void
    const customState = createState({
      mode: 'custom',
      directory: 'C:\\builds\\orca-renderer',
      epoch: 2
    })
    bridge.chooseCustomFrontendDirectory.mockImplementation(
      () =>
        new Promise<CustomFrontendActionResult>((resolve) => {
          resolveChoose = resolve
        })
    )

    render(<CustomFrontendSetting />)

    await waitFor(() => {
      expect(screen.getByText('Custom frontend')).toBeDefined()
      expect(screen.getByText('Built-in')).toBeDefined()
    })
    expect(screen.queryByRole('textbox')).toBeNull()

    const chooseBtn = screen.getByRole('button', { name: 'Choose local build folder…' })
    fireEvent.click(chooseBtn)
    fireEvent.click(chooseBtn)

    expect(bridge.chooseCustomFrontendDirectory).toHaveBeenCalledTimes(1)
    expect(bridge.chooseCustomFrontendDirectory).toHaveBeenCalledWith()
    expect(screen.getByRole('button', { name: 'Choosing…' }).hasAttribute('disabled')).toBe(true)

    await act(async () => {
      resolveChoose({ ok: true, state: customState })
    })

    await waitFor(() => {
      expect(screen.getByText('Custom')).toBeDefined()
      expect(screen.getByText('C:\\builds\\orca-renderer')).toBeDefined()
      expect(screen.getByRole('button', { name: 'Change folder…' })).toBeDefined()
      expect(screen.getByRole('button', { name: 'Safe reload now' })).toBeDefined()
      expect(screen.getByRole('button', { name: 'Restore built-in' })).toBeDefined()
    })
  })

  it('shows update banner, handles reload/restore zero-arg actions, and unsubscribes on unmount', async () => {
    const bridge = installDesktopBridge(
      createState({
        mode: 'custom',
        directory: '/Users/dev/orca-out/renderer',
        updateAvailable: false
      })
    )

    const { unmount } = render(<CustomFrontendSetting />)

    await waitFor(() => {
      expect(screen.getByText('/Users/dev/orca-out/renderer')).toBeDefined()
    })
    expect(
      screen.queryByText(
        'New build detected in this folder. Reload safely to apply it without stopping local terminals.'
      )
    ).toBeNull()

    act(() => {
      bridge.emitState(
        createState({
          mode: 'custom',
          directory: '/Users/dev/orca-out/renderer',
          updateAvailable: true,
          epoch: 3
        })
      )
    })

    await waitFor(() => {
      expect(
        screen.getByText(
          'New build detected in this folder. Reload safely to apply it without stopping local terminals.'
        )
      ).toBeDefined()
    })

    const reloadBtn = screen.getByRole('button', { name: 'Safe reload now' })
    expect(reloadBtn.getAttribute('data-variant')).toBe('default')

    bridge.reloadCustomFrontend.mockResolvedValue({
      ok: true,
      state: createState({
        mode: 'custom',
        directory: '/Users/dev/orca-out/renderer',
        updateAvailable: false,
        epoch: 4
      })
    })
    bridge.restoreBundledFrontend.mockResolvedValue({
      ok: true,
      state: createState({
        mode: 'bundled',
        directory: null,
        epoch: 5
      })
    })
    fireEvent.click(reloadBtn)

    await waitFor(() => {
      expect(bridge.reloadCustomFrontend).toHaveBeenCalledTimes(1)
      expect(bridge.reloadCustomFrontend).toHaveBeenCalledWith()
      expect(
        screen.queryByText(
          'New build detected in this folder. Reload safely to apply it without stopping local terminals.'
        )
      ).toBeNull()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Restore built-in' }))

    await waitFor(() => {
      expect(bridge.restoreBundledFrontend).toHaveBeenCalledTimes(1)
      expect(bridge.restoreBundledFrontend).toHaveBeenCalledWith()
      expect(screen.getByText('Built-in')).toBeDefined()
    })

    unmount()
    expect(bridge.unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('does not show error alert when user cancels directory picker, and shows readable error on failure', async () => {
    const initial = createState({ mode: 'bundled' })
    const bridge = installDesktopBridge(initial)

    bridge.chooseCustomFrontendDirectory.mockResolvedValueOnce({
      ok: false,
      canceled: true,
      state: initial
    })

    render(<CustomFrontendSetting />)

    const chooseBtn = await screen.findByRole('button', { name: 'Choose local build folder…' })
    fireEvent.click(chooseBtn)

    await waitFor(() => {
      expect(bridge.chooseCustomFrontendDirectory).toHaveBeenCalledTimes(1)
    })
    expect(screen.queryByRole('alert')).toBeNull()

    bridge.chooseCustomFrontendDirectory.mockResolvedValueOnce({
      ok: false,
      errorCode: 'missing_index_html',
      state: createState({ mode: 'bundled', lastErrorCode: 'missing_index_html' })
    })
    fireEvent.click(chooseBtn)

    await waitFor(() => {
      const alert = screen.getByRole('alert')
      expect(alert.textContent).toContain(
        'The selected folder does not contain a regular index.html file.'
      )
    })
  })

  it('renders unavailable state with error message and directoryMissing warning', async () => {
    installDesktopBridge(
      createState({
        mode: 'unavailable',
        directory: 'C:\\builds\\missing-dist',
        directoryMissing: true,
        lastErrorCode: 'realpath_changed'
      })
    )

    render(<CustomFrontendSetting />)

    await waitFor(() => {
      expect(screen.getByText('Unavailable')).toBeDefined()
      expect(screen.getByText('C:\\builds\\missing-dist')).toBeDefined()
      expect(screen.getByRole('alert').textContent).toContain(
        "The approved folder's resolved path changed"
      )
      expect(
        screen.getByText(
          'The approved build folder is temporarily unavailable (for example, while rebuilding). Your current window stays usable until you reload or restore.'
        )
      ).toBeDefined()
    })
  })

  it('renders disabled-by-policy and disabled-by-safe-mode states with choose disabled', async () => {
    installDesktopBridge(
      createState({
        mode: 'disabled-by-policy',
        lastErrorCode: 'managed_disabled'
      })
    )

    const { unmount } = render(<CustomFrontendSetting />)

    await waitFor(() => {
      expect(screen.getByText('Disabled by policy')).toBeDefined()
      expect(
        screen.getByText('Custom frontend is disabled by managed device policy.')
      ).toBeDefined()
    })
    expect(
      screen.getByRole('button', { name: 'Choose local build folder…' }).hasAttribute('disabled')
    ).toBe(true)
    expect(screen.queryByRole('alert')).toBeNull()

    unmount()

    installDesktopBridge(
      createState({
        mode: 'disabled-by-safe-mode',
        directory: 'C:\\builds\\saved-dist',
        lastErrorCode: 'safe_mode_disabled'
      })
    )

    render(<CustomFrontendSetting />)

    await waitFor(() => {
      expect(screen.getByText('Safe mode')).toBeDefined()
      expect(
        screen.getByText(
          'Custom frontend is disabled for this session because Orca launched in safe mode (--disable-custom-frontend or ORCA_DISABLE_CUSTOM_FRONTEND=1).'
        )
      ).toBeDefined()
    })
    expect(screen.getByRole('button', { name: 'Change folder…' }).hasAttribute('disabled')).toBe(
      true
    )
    expect(screen.getByRole('button', { name: 'Restore built-in' }).hasAttribute('disabled')).toBe(
      false
    )
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('CustomFrontendSetting (web-client & legacy host hiding)', () => {
  it('returns null in paired web-client without calling the desktop bridge', () => {
    const bridge = installDesktopBridge(createState({ mode: 'bundled' }))
    Reflect.set(window, '__ORCA_WEB_CLIENT__', true)

    const { container } = render(<CustomFrontendSetting />)

    expect(container.firstChild).toBeNull()
    expect(bridge.getCustomFrontendState).not.toHaveBeenCalled()
  })

  it('returns null on older hosts missing getCustomFrontendState bridge', () => {
    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: { app: {} }
    })

    const { container } = render(<CustomFrontendSetting />)

    expect(container.firstChild).toBeNull()
    expect(getCustomFrontendEntries({ showCustomFrontend: true })).toEqual([])
  })

  it('returns null when the host reports supported: false', async () => {
    const bridge = installDesktopBridge(createState({ supported: false }))

    const { container } = render(<CustomFrontendSetting />)

    await waitFor(() => {
      expect(bridge.getCustomFrontendState).toHaveBeenCalledTimes(1)
    })
    expect(container.firstChild).toBeNull()
  })
})

describe('CustomFrontendSetting (bilingual copy & Settings search)', () => {
  it('matches English and Chinese search queries and renders Chinese copy in zh locale', async () => {
    installDesktopBridge(createState({ mode: 'bundled' }))
    if (!i18n.hasResourceBundle('zh', 'translation')) {
      i18n.addResourceBundle('zh', 'translation', zhLocale, false, false, { skipCopy: true })
    }

    // First lookup starts the host capability probe; once supported: true resolves, search indexes it.
    getAppearancePaneSearchEntries({ showCustomFrontend: true })
    const customEnEntry = await waitFor(() => {
      const entry = getAppearancePaneSearchEntries({ showCustomFrontend: true }).find(
        (candidate) => candidate.targetSectionId === CUSTOM_FRONTEND_SETTING_ID
      )
      expect(entry).toBeDefined()
      return entry!
    })
    expect(matchesSettingsSearch('custom frontend', customEnEntry)).toBe(true)

    await act(async () => {
      await i18n.changeLanguage('zh')
    })

    const zhEntries = getCustomFrontendEntries({ showCustomFrontend: true })
    expect(zhEntries).toHaveLength(1)
    expect(matchesSettingsSearch('自定义前端', zhEntries[0])).toBe(true)
    expect(matchesSettingsSearch('custom frontend', zhEntries[0])).toBe(true)

    render(<CustomFrontendSetting />)

    await waitFor(() => {
      expect(screen.getByText('自定义前端')).toBeDefined()
      expect(screen.getByText('内置原版')).toBeDefined()
      expect(screen.getByRole('button', { name: '选择本地构建目录…' })).toBeDefined()
    })
  })
})

describe('CustomFrontendSetting (R1 regressions: B1-B6)', () => {
  it('ignores stale lower-epoch initial query and stale same-epoch action after newer push, while accepting newer epochs', async () => {
    let resolveInitial!: (state: CustomFrontendPublicState) => void
    const bridge = installDesktopBridge(createState({ mode: 'custom', epoch: 2 }))
    bridge.getCustomFrontendState.mockImplementation(
      () =>
        new Promise<CustomFrontendPublicState>((resolve) => {
          resolveInitial = resolve
        })
    )

    render(<CustomFrontendSetting />)

    act(() => {
      bridge.emitState(
        createState({
          mode: 'custom',
          directory: '/builds/v3',
          updateAvailable: true,
          epoch: 3
        })
      )
    })

    await waitFor(() => {
      expect(screen.getByText('/builds/v3')).toBeDefined()
      expect(
        screen.getByText(
          'New build detected in this folder. Reload safely to apply it without stopping local terminals.'
        )
      ).toBeDefined()
    })

    await act(async () => {
      resolveInitial(
        createState({
          mode: 'custom',
          directory: '/builds/v2',
          updateAvailable: false,
          epoch: 2
        })
      )
    })

    expect(screen.getByText('/builds/v3')).toBeDefined()
    expect(
      screen.getByText(
        'New build detected in this folder. Reload safely to apply it without stopping local terminals.'
      )
    ).toBeDefined()

    // Same-epoch concurrent push during an in-flight action must not be reverted by the action snapshot.
    act(() => {
      bridge.emitState(
        createState({
          mode: 'custom',
          directory: '/builds/v4',
          updateAvailable: false,
          epoch: 4
        })
      )
    })
    await waitFor(() => {
      expect(screen.getByText('/builds/v4')).toBeDefined()
    })

    let resolveChoose!: (res: CustomFrontendActionResult) => void
    bridge.chooseCustomFrontendDirectory.mockImplementation(
      () =>
        new Promise<CustomFrontendActionResult>((resolve) => {
          resolveChoose = resolve
        })
    )

    fireEvent.click(screen.getByRole('button', { name: 'Change folder…' }))
    act(() => {
      bridge.emitState(
        createState({
          mode: 'custom',
          directory: '/builds/v4',
          updateAvailable: true,
          epoch: 4
        })
      )
    })

    await act(async () => {
      resolveChoose({
        ok: false,
        canceled: true,
        state: createState({
          mode: 'custom',
          directory: '/builds/v4',
          updateAvailable: false,
          epoch: 4
        })
      })
    })

    expect(
      screen.getByText(
        'New build detected in this folder. Reload safely to apply it without stopping local terminals.'
      )
    ).toBeDefined()

    // Opposite case: an action returning a strictly newer epoch must supersede an earlier-epoch push.
    let resolveReload!: (res: CustomFrontendActionResult) => void
    bridge.reloadCustomFrontend.mockImplementation(
      () =>
        new Promise<CustomFrontendActionResult>((resolve) => {
          resolveReload = resolve
        })
    )
    fireEvent.click(screen.getByRole('button', { name: 'Safe reload now' }))
    act(() => {
      bridge.emitState(
        createState({
          mode: 'custom',
          directory: '/builds/v4',
          updateAvailable: true,
          epoch: 4
        })
      )
    })
    await act(async () => {
      resolveReload({
        ok: true,
        state: createState({
          mode: 'custom',
          directory: '/builds/v4',
          updateAvailable: false,
          epoch: 5
        })
      })
    })

    await waitFor(() => {
      expect(
        screen.queryByText(
          'New build detected in this folder. Reload safely to apply it without stopping local terminals.'
        )
      ).toBeNull()
    })
  })

  it('keeps search results hidden when supported is false or bridge rejects, and indexes once supported is true', async () => {
    // 1. supported: false
    installDesktopBridge(createState({ supported: false }))
    expect(
      getAppearancePaneSearchEntries({ showCustomFrontend: true }).some(
        (entry) => entry.targetSectionId === CUSTOM_FRONTEND_SETTING_ID
      )
    ).toBe(false)
    const { container: unsupportedContainer, unmount: unmountUnsupported } = render(
      <CustomFrontendSetting />
    )
    await waitFor(() => {
      expect(unsupportedContainer.firstChild).toBeNull()
    })
    expect(
      getAppearancePaneSearchEntries({ showCustomFrontend: true }).some(
        (entry) => entry.targetSectionId === CUSTOM_FRONTEND_SETTING_ID
      )
    ).toBe(false)
    unmountUnsupported()

    // 2. rejecting bridge (preload method exposed without main handler)
    const rejectingBridge = installDesktopBridge(createState({ supported: true }))
    rejectingBridge.getCustomFrontendState.mockRejectedValue(new Error('No IPC handler'))
    expect(
      getAppearancePaneSearchEntries({ showCustomFrontend: true }).some(
        (entry) => entry.targetSectionId === CUSTOM_FRONTEND_SETTING_ID
      )
    ).toBe(false)
    const { container: rejectedContainer, unmount: unmountRejected } = render(
      <CustomFrontendSetting />
    )
    await waitFor(() => {
      expect(rejectingBridge.getCustomFrontendState).toHaveBeenCalled()
    })
    expect(rejectedContainer.firstChild).toBeNull()
    expect(
      getAppearancePaneSearchEntries({ showCustomFrontend: true }).some(
        (entry) => entry.targetSectionId === CUSTOM_FRONTEND_SETTING_ID
      )
    ).toBe(false)
    unmountRejected()

    // 3. Opposite case: supported: true notifies subscribers and appears in search results
    installDesktopBridge(createState({ supported: true, mode: 'bundled' }))
    const listener = vi.fn()
    const unsubscribe = subscribeCustomFrontendSupport(listener)
    expect(
      getAppearancePaneSearchEntries({ showCustomFrontend: true }).some(
        (entry) => entry.targetSectionId === CUSTOM_FRONTEND_SETTING_ID
      )
    ).toBe(false)
    await waitFor(() => {
      expect(listener).toHaveBeenCalledTimes(1)
    })
    expect(
      getAppearancePaneSearchEntries({ showCustomFrontend: true }).some(
        (entry) => entry.targetSectionId === CUSTOM_FRONTEND_SETTING_ID
      )
    ).toBe(true)
    unsubscribe()
  })

  it('announces updateAvailable and directoryMissing via polite status live regions and preserves reload focus', async () => {
    const bridge = installDesktopBridge(
      createState({
        mode: 'custom',
        directory: '/builds/live-focus',
        updateAvailable: false,
        directoryMissing: false,
        epoch: 1
      })
    )

    render(<CustomFrontendSetting />)

    const reloadBtnBefore = await screen.findByRole('button', { name: 'Safe reload now' })
    expect(reloadBtnBefore.getAttribute('data-variant')).toBe('outline')
    const statusRegionsBefore = screen.getAllByRole('status')
    expect(statusRegionsBefore).toHaveLength(1)
    expect(statusRegionsBefore[0].getAttribute('aria-live')).toBe('polite')
    expect(statusRegionsBefore[0].textContent).toBe('')

    reloadBtnBefore.focus()
    expect(document.activeElement).toBe(reloadBtnBefore)

    act(() => {
      bridge.emitState(
        createState({
          mode: 'custom',
          directory: '/builds/live-focus',
          updateAvailable: true,
          directoryMissing: true,
          epoch: 1
        })
      )
    })

    const reloadBtnAfter = await screen.findByRole('button', { name: 'Safe reload now' })
    expect(reloadBtnAfter).toBe(reloadBtnBefore)
    expect(document.activeElement).toBe(reloadBtnBefore)
    expect(reloadBtnAfter.getAttribute('data-variant')).toBe('default')

    const statusRegions = screen.getAllByRole('status')
    expect(statusRegions).toHaveLength(1)
    expect(statusRegions[0]).toBe(statusRegionsBefore[0])
    expect(statusRegions[0].getAttribute('aria-live')).toBe('polite')
    expect(statusRegions[0].textContent).toContain('New build detected')
    expect(statusRegions[0].textContent).toContain('temporarily unavailable')

    fireEvent.click(reloadBtnAfter)
    await waitFor(() => {
      expect(bridge.reloadCustomFrontend).toHaveBeenCalledTimes(1)
    })
  })

  it('uses AA color-mix destructive ink and narrow-viewport wrapping classes on buttons and banners', async () => {
    installDesktopBridge(
      createState({
        mode: 'disabled-by-safe-mode',
        lastErrorCode: 'load_failed'
      })
    )

    render(<CustomFrontendSetting />)

    const alert = await screen.findByRole('alert')
    expect(alert.className).toContain(
      'text-[color-mix(in_srgb,var(--destructive)_75%,var(--foreground))]'
    )
    expect(alert.className).toContain('min-w-0')

    const chooseBtn = screen.getByRole('button', { name: 'Choose local build folder…' })
    expect(chooseBtn.className).toContain('min-w-0')
    expect(chooseBtn.className).toContain('max-w-full')
    expect(chooseBtn.className).toContain('whitespace-normal')
    expect(chooseBtn.className).toContain('[overflow-wrap:anywhere]')
  })
})

describe('CustomFrontendSetting (R2 regressions: B1, B2, B5)', () => {
  it('keeps pushed realpath_changed error when stale same-epoch or lower-epoch action fails, while showing fresh action errors', async () => {
    const base = { mode: 'custom' as const, directory: '/builds/v1' }
    const bridge = installDesktopBridge(createState({ ...base, epoch: 4, lastErrorCode: null }))
    const emit = (patch: Partial<CustomFrontendPublicState>) =>
      act(() => bridge.emitState(createState({ ...base, ...patch })))
    let resolveSame!: (res: CustomFrontendActionResult) => void
    let resolveHigher!: (res: CustomFrontendActionResult) => void
    bridge.chooseCustomFrontendDirectory
      .mockImplementationOnce(() => new Promise((r) => (resolveSame = r)))
      .mockImplementationOnce(() => new Promise((r) => (resolveHigher = r)))

    render(<CustomFrontendSetting />)
    fireEvent.click(await screen.findByRole('button', { name: 'Change folder…' }))

    emit({ directoryMissing: true, lastErrorCode: 'realpath_changed', epoch: 4 })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('resolved path'))
    await act(async () =>
      resolveSame({
        ok: false,
        state: createState({ ...base, lastErrorCode: 'missing_index_html', epoch: 4 })
      })
    )
    expect(screen.getByRole('alert').textContent).toContain('resolved path')
    expect(screen.getByRole('alert').textContent).not.toContain('index.html')

    fireEvent.click(screen.getByRole('button', { name: 'Change folder…' }))
    emit({
      mode: 'unavailable',
      directoryMissing: true,
      lastErrorCode: 'realpath_changed',
      epoch: 5
    })
    await act(async () =>
      resolveHigher({
        ok: false,
        errorCode: 'missing_index_html',
        state: createState({ ...base, lastErrorCode: 'missing_index_html', epoch: 4 })
      })
    )
    expect(screen.getByRole('alert').textContent).toContain('resolved path')
    expect(screen.getByRole('alert').textContent).not.toContain('index.html')

    // Opposite case: fresh failed action displays its error, and a later push clears it.
    emit({ directory: '/builds/v2', epoch: 6 })
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    bridge.chooseCustomFrontendDirectory.mockResolvedValueOnce({
      ok: false,
      state: createState({
        ...base,
        directory: '/builds/v2',
        lastErrorCode: 'missing_index_html',
        epoch: 6
      })
    })
    fireEvent.click(screen.getByRole('button', { name: 'Change folder…' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('index.html'))
    emit({ mode: 'unavailable', directory: '/builds/v2', lastErrorCode: 'load_failed', epoch: 6 })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Failed to load'))
  })

  it('refreshes useSettingsNavigationMetadata search results when support resolves true, removes on revoke, and ignores late probe rejection', async () => {
    let resolveProbe!: (state: CustomFrontendPublicState) => void
    const bridge = installDesktopBridge(createState({ supported: true, mode: 'bundled' }))
    bridge.getCustomFrontendState.mockImplementation(() => new Promise((r) => (resolveProbe = r)))

    function NavSearchProbe() {
      const sections = useSettingsNavigationMetadata()
      const hits = rankSettingsSearchResults(
        'custom frontend',
        buildSettingsSearchResults(sections, () => undefined)
      )
      return <output data-testid="nav-targets">{hits.map((h) => h.targetId).join(',')}</output>
    }

    const { unmount } = render(<NavSearchProbe />)
    const targets = () => screen.getByTestId('nav-targets').textContent ?? ''
    expect(targets()).not.toContain(CUSTOM_FRONTEND_SETTING_ID)

    await act(async () => resolveProbe(createState({ supported: true, mode: 'bundled' })))
    await waitFor(() => expect(targets()).toContain(CUSTOM_FRONTEND_SETTING_ID))

    act(() => recordCustomFrontendSupport(bridge.getCustomFrontendState, false))
    await waitFor(() => expect(targets()).not.toContain(CUSTOM_FRONTEND_SETTING_ID))
    unmount()

    let rejectLate!: (reason: unknown) => void
    const late = installDesktopBridge(createState({ supported: true, mode: 'bundled' }))
    late.getCustomFrontendState.mockImplementation(
      () => new Promise((_, rej) => (rejectLate = rej))
    )
    expect(getCustomFrontendEntries({ showCustomFrontend: true })).toEqual([])
    recordCustomFrontendSupport(late.getCustomFrontendState, true)
    expect(getCustomFrontendEntries({ showCustomFrontend: true })).toHaveLength(1)
    await act(async () => {
      rejectLate(new Error('late probe timeout'))
      await Promise.resolve()
    })
    expect(getCustomFrontendEntries({ showCustomFrontend: true })).toHaveLength(1)
  })

  it('pre-mounts an empty polite status region on mount and updates the same node in place for updateAvailable and directoryMissing', async () => {
    const base = { mode: 'custom' as const, directory: '/builds/aria22', epoch: 1 }
    const bridge = installDesktopBridge(createState({ ...base }))
    const emit = (patch: Partial<CustomFrontendPublicState>) =>
      act(() => bridge.emitState(createState({ ...base, ...patch })))
    const updateCopy =
      'New build detected in this folder. Reload safely to apply it without stopping local terminals.'
    const missingCopy =
      'The approved build folder is temporarily unavailable (for example, while rebuilding). Your current window stays usable until you reload or restore.'

    render(<CustomFrontendSetting />)
    await screen.findByRole('button', { name: 'Safe reload now' })

    const statusBefore = screen.getByRole('status')
    expect(statusBefore.getAttribute('aria-live')).toBe('polite')
    expect(statusBefore.getAttribute('aria-atomic')).toBe('true')
    expect(statusBefore.className).toContain('sr-only')
    expect(statusBefore.textContent).toBe('')

    emit({ updateAvailable: true })
    await waitFor(() => {
      expect(screen.getByRole('status')).toBe(statusBefore)
      expect(statusBefore.textContent).toContain('New build detected')
    })
    expect(screen.getByText(updateCopy).closest('div')?.getAttribute('role')).toBeNull()
    expect(screen.getByText(updateCopy).closest('div')?.getAttribute('aria-live')).toBeNull()

    emit({ updateAvailable: true, directoryMissing: true })
    await waitFor(() => {
      expect(screen.getByRole('status')).toBe(statusBefore)
      expect(statusBefore.textContent).toContain('New build detected')
      expect(statusBefore.textContent).toContain('temporarily unavailable')
    })
    expect(screen.getByText(missingCopy).closest('div')?.getAttribute('role')).toBeNull()
    expect(screen.getByText(missingCopy).closest('div')?.getAttribute('aria-live')).toBeNull()

    emit({ mode: 'unavailable', lastErrorCode: 'load_failed', epoch: 2 })
    await waitFor(() => {
      expect(screen.getByRole('status')).toBe(statusBefore)
      expect(statusBefore.textContent).toBe('')
      expect(screen.getByRole('alert').textContent).toContain('Failed to load')
    })
  })

  it('reduced_motion_zero_ms_and_item101_layout_preserved', async () => {
    const mql = window.matchMedia.bind(window)
    vi.spyOn(window, 'matchMedia').mockImplementation((q) => {
      const r = mql(q)
      if (q === '(prefers-reduced-motion: reduce)') {
        Object.defineProperty(r, 'matches', { get: () => true })
      }
      return r
    })
    const bridge = installDesktopBridge(createState({ mode: 'bundled', epoch: 1 }))
    const emit = (patch: Partial<CustomFrontendPublicState>) =>
      act(() => bridge.emitState(createState(patch)))
    render(<CustomFrontendSetting />)
    const badge = await screen.findByTestId('custom-frontend-mode-badge')
    expect(badge.querySelector('svg')).not.toBeNull()
    emit({ mode: 'custom', directory: '/builds/rm', updateAvailable: true, epoch: 2 })
    await waitFor(() => expect(badge.getAttribute('data-mode')).toBe('custom'))
    expect(screen.getByTestId('custom-frontend-mode-badge')).toBe(badge)
    emit({ mode: 'bundled', directory: null, updateAvailable: false, epoch: 3 })
    expect(screen.getByTestId('custom-frontend-mode-badge')).toBe(badge)
    expect(screen.queryByTestId('custom-frontend-directory-exiting')).toBeNull()
    vi.restoreAllMocks()
  })
})
