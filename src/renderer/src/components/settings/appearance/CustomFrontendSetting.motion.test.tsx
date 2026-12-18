// @vitest-environment happy-dom

import fs from 'node:fs'
import path from 'node:path'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  CustomFrontendActionResult,
  CustomFrontendPublicState
} from '../../../../../preload/api/app-api'
import { FORK_DURATION_EXIT_MS } from '@/components/fork-motion'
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

function installDesktopBridge(initialState: CustomFrontendPublicState) {
  let listener: ((state: CustomFrontendPublicState) => void) | null = null
  const bridge = {
    getCustomFrontendState: vi.fn<() => Promise<CustomFrontendPublicState>>(() =>
      Promise.resolve(initialState)
    ),
    chooseCustomFrontendDirectory: vi.fn<() => Promise<CustomFrontendActionResult>>(() =>
      Promise.resolve({ ok: true, state: initialState })
    ),
    reloadCustomFrontend: vi.fn<() => Promise<CustomFrontendActionResult>>(() =>
      Promise.resolve({ ok: true, state: initialState })
    ),
    restoreBundledFrontend: vi.fn<() => Promise<CustomFrontendActionResult>>(() =>
      Promise.resolve({ ok: true, state: createState({ mode: 'bundled', epoch: 99 }) })
    ),
    reportCustomFrontendReady: vi.fn<() => void>(),
    onCustomFrontendStateChanged: vi.fn<
      (cb: (state: CustomFrontendPublicState) => void) => () => void
    >((cb) => {
      listener = cb
      return () => {}
    }),
    emitState: (next: CustomFrontendPublicState) => listener?.(next)
  }

  Object.defineProperty(window, 'api', {
    configurable: true,
    writable: true,
    value: { app: bridge }
  })
  return bridge
}

const originalWindowApiDescriptor = Object.getOwnPropertyDescriptor(window, 'api')

function restoreWindowApi(): void {
  if (originalWindowApiDescriptor) {
    Object.defineProperty(window, 'api', originalWindowApiDescriptor)
  } else {
    Reflect.deleteProperty(window, 'api')
  }
}

beforeEach(() => {
  mockState.settingsSearchQuery = ''
  restoreWindowApi()
})

afterEach(() => {
  cleanup()
  restoreWindowApi()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('CustomFrontendSetting motion & exit-freeze invariants (B4/B6/B7)', () => {
  it('freezes dynamic directory & notice payloads across 280ms exit, overwrites on reopen, and drops outer space-y', async () => {
    const bridge = installDesktopBridge(
      createState({
        mode: 'custom',
        directory: '/builds/freeze-v1',
        updateAvailable: true,
        directoryMissing: true,
        lastErrorCode: 'load_failed',
        epoch: 1
      })
    )

    const { container } = render(<CustomFrontendSetting />)
    await waitFor(() => expect(screen.getByText('/builds/freeze-v1')).toBeTruthy())

    const root = container.querySelector('.orca-cf-root')
    expect(root?.className).not.toContain('space-y-3')
    expect(screen.getByRole('alert').textContent).toContain('Failed to load')

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    act(() => {
      bridge.emitState(
        createState({
          mode: 'bundled',
          directory: null,
          updateAvailable: false,
          directoryMissing: false,
          lastErrorCode: null,
          epoch: 2
        })
      )
    })

    // During the 280ms exit window, all dynamic payloads stay frozen inside inert exiting ForkCollapse.
    const exitingDir = screen.getByTestId('custom-frontend-directory-exiting')
    expect(exitingDir.textContent).toContain('/builds/freeze-v1')
    expect(exitingDir.closest('[data-fm-state]')?.getAttribute('data-fm-state')).toBe('exiting')
    expect(exitingDir.closest('[data-fm-state]')?.hasAttribute('inert')).toBe(true)
    expect(container.textContent).toContain('New build detected in this folder')
    expect(container.textContent).toContain('temporarily unavailable')
    expect(container.textContent).toContain('Failed to load')
    expect(screen.queryByRole('alert')).toBeNull()

    // Reopening mid-exit with new path & error overwrites frozen snapshots immediately.
    act(() => {
      bridge.emitState(
        createState({
          mode: 'unavailable',
          directory: '/builds/freeze-v2',
          lastErrorCode: 'boot_timeout',
          epoch: 3
        })
      )
    })
    expect(screen.getByTestId('custom-frontend-directory-card').textContent).toContain(
      '/builds/freeze-v2'
    )
    expect(screen.getByRole('alert').textContent).toContain('did not report ready in time')

    // Closing again and advancing 280ms clears exiting nodes completely.
    act(() => {
      bridge.emitState(createState({ mode: 'bundled', directory: null, epoch: 4 }))
    })
    act(() => {
      vi.advanceTimersByTime(FORK_DURATION_EXIT_MS)
    })
    expect(screen.queryByTestId('custom-frontend-directory-exiting')).toBeNull()
    expect(container.textContent).not.toContain('/builds/freeze-v2')
    expect(container.textContent).not.toContain('did not report ready in time')
  })

  it('covers reload button, mode badge, and pixel avatar controls under prefers-reduced-motion', () => {
    const cfCss = fs.readFileSync(path.join(__dirname, 'custom-frontend-setting.css'), 'utf8')
    expect(cfCss).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*\.orca-cf-reload-wrap\s*>\s*\[data-slot='button'\][\s\S]*transition:\s*none\s*!important;/
    )

    const paCss = fs.readFileSync(
      path.join(__dirname, '..', '..', 'pixel-avatars', 'pixel-avatars.css'),
      'utf8'
    )
    expect(paCss).toMatch(
      /\[data-pa-modal-state='exiting'\][\s\S]*pointer-events:\s*none\s*!important;/
    )
    expect(paCss).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*\.orca-pa-tabs-wrap\s+\[data-slot='tabs-trigger'\][\s\S]*transition:\s*none\s*!important;/
    )
  })
})
