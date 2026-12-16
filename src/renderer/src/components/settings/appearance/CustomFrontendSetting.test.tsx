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
  CUSTOM_FRONTEND_SETTING_ID,
  getAppearancePaneSearchEntries,
  getCustomFrontendEntries,
  subscribeCustomFrontendSupport
} from './appearance-search'
import { CustomFrontendSetting } from './CustomFrontendSetting'

const { mockState } = vi.hoisted(() => ({
  mockState: {
    settingsSearchQuery: ''
  }
}))

vi.mock('@/store/retained-views/app-state-view', () => ({
  useAppStateValue: (selector: (state: typeof mockState) => unknown) => selector(mockState)
}))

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
  delete (window as unknown as { __ORCA_WEB_CLIENT__?: boolean }).__ORCA_WEB_CLIENT__
  if (originalWindowApiDescriptor) {
    Object.defineProperty(window, 'api', originalWindowApiDescriptor)
  } else {
    delete (window as unknown as { api?: unknown }).api
  }
}

beforeEach(() => {
  mockState.settingsSearchQuery = ''
  clearWindowOverrides()
})

afterEach(async () => {
  cleanup()
  clearWindowOverrides()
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
    ;(window as unknown as { __ORCA_WEB_CLIENT__?: boolean }).__ORCA_WEB_CLIENT__ = true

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
    expect(screen.queryAllByRole('status')).toHaveLength(0)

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
    expect(statusRegions).toHaveLength(2)
    for (const region of statusRegions) {
      expect(region.getAttribute('aria-live')).toBe('polite')
    }
    expect(statusRegions.some((r) => r.textContent?.includes('New build detected'))).toBe(true)
    expect(statusRegions.some((r) => r.textContent?.includes('temporarily unavailable'))).toBe(true)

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
