import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createCustomFrontendController,
  type CustomFrontendControllerDependencies
} from './frontend-controller'
import { createCustomFrontendPreferences } from './frontend-preferences'
import type { CustomFrontendWatchCallbacks } from './frontend-watch'

const MAIN = 17
const ENTRY = 'orca-ui://app/index.html'
let sandbox: string
let build: string
let preferences: ReturnType<typeof createCustomFrontendPreferences>
let dispose: (() => void) | undefined

beforeEach(async () => {
  sandbox = await realpath(await mkdtemp(join(tmpdir(), 'orca-frontend-controller-')))
  build = join(sandbox, 'build')
  await mkdir(build)
  await writeFile(join(build, 'index.html'), '<main>Approved build</main>')
  preferences = createCustomFrontendPreferences(sandbox)
})

afterEach(async () => {
  dispose?.()
  dispose = undefined
  vi.useRealTimers()
  await rm(sandbox, { recursive: true, force: true })
})

function harness(overrides: Partial<CustomFrontendControllerDependencies> = {}) {
  const loads: [string, number][] = []
  const recovery: string[] = []
  const watchers: { listener: CustomFrontendWatchCallbacks; active: boolean }[] = []
  let resume: (() => void) | undefined
  const controller = createCustomFrontendController({
    webContentsId: MAIN,
    profileId: 'current',
    bundledDocumentUrl: 'file:///bundled/index.html',
    preferences,
    safeModeDisabled: false,
    isManaged: () => false,
    chooseDirectory: async () => build,
    confirmTrust: async () => true,
    checkpoint: async () => true,
    navigate: (target) => {
      loads.push([target.mode, target.epoch])
    },
    promptRecovery: async (reason) => {
      recovery.push(reason)
      return null
    },
    warnPersistenceFailure: () => {},
    quit: () => {},
    onStateChanged: () => {},
    onResume: (listener) => {
      resume = listener
      return () => {
        resume = undefined
      }
    },
    watch: (_root, _version, listener) => {
      const watch = { listener, active: true }
      watchers.push(watch)
      return {
        dispose: () => {
          watch.active = false
        }
      }
    },
    ...overrides
  })
  dispose = controller.dispose
  return { controller, loads, recovery, watchers, resume: () => resume?.() }
}

async function saveApproval(): Promise<void> {
  await preferences.save('current', { approvedRealRoot: build, approvedAt: 1, version: 1 })
}

describe('custom frontend source transactions', () => {
  it('serializes chooser, refresh and restore, without waiting for page load completion', async () => {
    const confirming = Promise.withResolvers<void>()
    const confirm = Promise.withResolvers<boolean>()
    const load = Promise.withResolvers<void>()
    const loads: [string, number][] = []
    const { controller } = harness({
      confirmTrust: async () => {
        confirming.resolve()
        return confirm.promise
      },
      navigate: ({ mode, epoch }) => {
        loads.push([mode, epoch])
        return mode === 'custom' ? load.promise : undefined
      }
    })
    await controller.start()
    const choose = controller.chooseAndApproveDirectory()
    await confirming.promise
    const reload = controller.reloadCustomFrontend()
    const restore = controller.restoreBundled()
    expect(loads).toEqual([['bundled', 1]])
    expect(await preferences.read('current')).toBeNull()
    confirm.resolve(true)
    try {
      const actions = await Promise.all([choose, reload, restore])
      expect(actions.map(({ ok, state }) => [ok, state.mode, state.epoch])).toEqual([
        [true, 'custom', 2],
        [true, 'custom', 3],
        [true, 'bundled', 4]
      ])
      expect(loads).toEqual([
        ['bundled', 1],
        ['custom', 2],
        ['custom', 3],
        ['bundled', 4]
      ])
      expect(await preferences.read('current')).toBeNull()
    } finally {
      load.resolve()
    }
  })

  it.each(['EACCES', 'EROFS'])(
    'revokes the old document before a restore write fails with %s',
    async (code) => {
      await saveApproval()
      const clearStarted = Promise.withResolvers<void>()
      const clear = Promise.withResolvers<void>()
      const warnings: string[] = []
      const { controller, loads, watchers } = harness({
        preferences: {
          ...preferences,
          clear: () => {
            clearStarted.resolve()
            return clear.promise
          }
        },
        warnPersistenceFailure: () => warnings.push('restore not saved')
      })
      await controller.start()
      expect(controller.isAuthorizedCustomDocumentUrl(MAIN, ENTRY)).toBe(true)
      const restoring = controller.restoreBundled()
      await clearStarted.promise
      expect(controller.getState()).toMatchObject({ mode: 'bundled', directory: null, epoch: 2 })
      expect(loads.at(-1)).toEqual(['bundled', 2])
      expect(watchers[0].active).toBe(false)
      expect(controller.isAuthorizedCustomDocumentUrl(MAIN, ENTRY)).toBe(false)
      clear.reject(Object.assign(new Error('Read-only preferences'), { code }))
      expect(await restoring).toMatchObject({
        ok: false,
        errorCode: 'persistence_failed',
        state: { mode: 'bundled', lastErrorCode: 'persistence_failed', epoch: 2 }
      })
      expect((await preferences.read('current'))?.approvedRealRoot).toBe(build)
      expect(warnings).toEqual(['restore not saved'])
    }
  )

  it('revalidates the displayed root after confirmation', async () => {
    const alternate = join(sandbox, 'alternate')
    await mkdir(alternate)
    await writeFile(join(alternate, 'index.html'), 'Unapproved frontend')
    const { controller, loads } = harness({
      confirmTrust: async () => {
        await rename(build, join(sandbox, 'original'))
        await symlink(alternate, build, 'junction')
        return true
      }
    })
    await controller.start()
    expect(await controller.chooseAndApproveDirectory()).toMatchObject({
      ok: false,
      errorCode: 'realpath_changed'
    })
    expect(await preferences.read('current')).toBeNull()
    expect(loads).toEqual([['bundled', 1]])
  })

  it('requires a committed preference before switching into a chosen build', async () => {
    const path = join(sandbox, 'custom-frontend.json')
    const { controller, loads } = harness({
      confirmTrust: async () => {
        await writeFile(path, 'corrupt after startup')
        return true
      }
    })
    await controller.start()
    expect(await controller.chooseAndApproveDirectory()).toMatchObject({
      ok: false,
      errorCode: 'persistence_failed'
    })
    expect(loads).toEqual([['bundled', 1]])
    expect(await readFile(path, 'utf8')).toBe('corrupt after startup')
  })

  it.each([
    ['declines', () => Promise.resolve(false)],
    [
      'throws',
      () => {
        throw new Error('Renderer already gone')
      }
    ]
  ] as const)('allows emergency restore when the checkpoint %s', async (_outcome, checkpoint) => {
    await saveApproval()
    const { controller, loads } = harness({ checkpoint })
    await controller.start()
    expect(await controller.restoreBundled()).toMatchObject({
      ok: false,
      state: { mode: 'custom', epoch: 1 }
    })
    expect((await preferences.read('current'))?.approvedRealRoot).toBe(build)
    expect(await controller.restoreBundled(true)).toMatchObject({
      ok: true,
      state: { mode: 'bundled', epoch: 2 }
    })
    expect(loads.at(-1)).toEqual(['bundled', 2])
    expect(await preferences.read('current')).toBeNull()
  })
})

describe('startup precedence and first-frame monitoring', () => {
  it.each([
    {
      safeModeDisabled: true,
      isManaged: () => true,
      mode: 'disabled-by-safe-mode',
      error: 'safe_mode_disabled'
    },
    {
      safeModeDisabled: false,
      isManaged: () => true,
      mode: 'disabled-by-policy',
      error: 'managed_disabled'
    },
    {
      safeModeDisabled: false,
      isManaged: () => Promise.reject(new Error('Policy unavailable')),
      mode: 'disabled-by-policy',
      error: 'managed_disabled'
    }
  ])(
    'uses $mode when the approval is otherwise valid',
    async ({ safeModeDisabled, isManaged, mode, error }) => {
      await saveApproval()
      const { controller } = harness({ safeModeDisabled, isManaged })
      expect(await controller.start()).toMatchObject({ state: { mode, lastErrorCode: error } })
      expect(controller.getDocumentSnapshot(MAIN)?.approvedRealRoot).toBeNull()
      expect(controller.isAuthorizedCustomDocumentUrl(MAIN, ENTRY)).toBe(false)
    }
  )

  it('starts bundled when persisted approvals are corrupt', async () => {
    const path = join(sandbox, 'custom-frontend.json')
    await writeFile(path, '{broken')
    const { controller } = harness()
    expect(await controller.start()).toMatchObject({
      state: { mode: 'bundled', lastErrorCode: 'persistence_failed' }
    })
    expect(await readFile(path, 'utf8')).toBe('{broken')
  })

  it('loads the bundled document when the approved root has been redirected', async () => {
    await saveApproval()
    const alternate = join(sandbox, 'alternate')
    await mkdir(alternate)
    await writeFile(join(alternate, 'index.html'), '<main>Not approved</main>')
    await rename(build, join(sandbox, 'original'))
    await symlink(alternate, build, 'junction')
    const { controller, loads } = harness()
    expect(await controller.start()).toMatchObject({
      state: { mode: 'unavailable', lastErrorCode: 'realpath_changed' }
    })
    expect(loads).toEqual([['unavailable', 1]])
    expect(controller.getDocumentSnapshot(MAIN)?.expectedDocumentUrl).toBe(
      'file:///bundled/index.html'
    )
    expect(controller.isAuthorizedCustomDocumentUrl(MAIN, ENTRY)).toBe(false)
  })

  it('suppresses stale and foreign callbacks and restarts the boot deadline on wake', async () => {
    vi.useFakeTimers()
    await saveApproval()
    const { controller, watchers, recovery, resume } = harness()
    await controller.start()
    const oldEpoch = controller.getState().epoch
    await controller.reloadCustomFrontend()
    const epoch = controller.getState().epoch
    watchers[0].listener.onUpdateDetected()
    watchers[0].listener.onAvailabilityChanged('realpath_changed')
    expect(controller.getState()).toMatchObject({
      epoch: 2,
      updateAvailable: false,
      directoryMissing: false
    })
    expect(controller.isAuthorizedCustomDocumentUrl(MAIN + 1, ENTRY)).toBe(false)
    expect(controller.isAuthorizedCustomDocumentUrl(MAIN, `${ENTRY}/`)).toBe(false)
    expect(controller.isAuthorizedCustomDocumentUrl(MAIN, `${ENTRY}?build=next#settings`)).toBe(
      true
    )
    controller.reportLoadFailure(MAIN, oldEpoch, true, -6)
    controller.reportRendererGone(MAIN + 1, epoch)
    controller.reportLoadFailure(MAIN, epoch, false, -6)
    controller.reportLoadFailure(MAIN, epoch, true, -3)
    controller.reportReady(MAIN, oldEpoch, ENTRY)
    controller.reportReady(MAIN + 1, epoch, ENTRY)
    controller.reportReady(MAIN, epoch, 'orca-ui://app/other.html')
    await vi.advanceTimersByTimeAsync(19_000)
    resume()
    await vi.advanceTimersByTimeAsync(19_000)
    expect(recovery).toEqual([])
    await vi.advanceTimersByTimeAsync(1_000)
    expect(recovery).toEqual(['boot_timeout'])
  })

  it('cancels the deadline on a current ready event and handles a later renderer crash', async () => {
    vi.useFakeTimers()
    await saveApproval()
    const { controller, recovery, resume } = harness()
    await controller.start()
    const epoch = controller.getState().epoch
    controller.reportReady(MAIN, epoch, ENTRY)
    resume()
    await vi.advanceTimersByTimeAsync(25_000)
    expect(recovery).toEqual([])
    controller.reportRendererGone(MAIN, epoch)
    await vi.advanceTimersByTimeAsync(0)
    expect(recovery).toEqual(['load_failed'])
  })

  it('offers recovery after a canceled boot timeout and a later crash in the same epoch', async () => {
    vi.useFakeTimers()
    await saveApproval()
    const { controller, recovery } = harness()
    await controller.start()
    const { epoch } = controller.getState()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(recovery).toEqual(['boot_timeout'])
    controller.reportReady(MAIN, epoch, ENTRY)
    controller.reportRendererGone(MAIN, epoch)
    await controller.start()
    expect(recovery).toEqual(['boot_timeout', 'load_failed'])
    expect(controller.getState().epoch).toBe(epoch)
  })

  it('offers recovery again when retry could not load a missing build', async () => {
    await saveApproval()
    const prompts: string[] = []
    const { controller } = harness({
      promptRecovery: async (reason) => {
        prompts.push(reason)
        return prompts.length === 1 ? 'retry' : null
      }
    })
    await controller.start()
    const { epoch } = controller.getState()
    await rm(join(build, 'index.html'))
    controller.reportLoadFailure(MAIN, epoch, true, -6)
    expect((await controller.start()).state).toMatchObject({
      epoch,
      lastErrorCode: 'missing_index_html'
    })
    controller.reportRendererGone(MAIN, epoch)
    await controller.start()
    expect(prompts).toEqual(['load_failed', 'load_failed'])
  })

  it('blocks custom authority on a safe-mode request and keeps the saved approval', async () => {
    await saveApproval()
    const { controller, watchers } = harness()
    await controller.start()
    const safeMode = controller.disableForSafeMode()
    expect(controller.isAuthorizedCustomDocumentUrl(MAIN, ENTRY)).toBe(false)
    expect(await safeMode).toMatchObject({
      state: { mode: 'disabled-by-safe-mode', epoch: 2, lastErrorCode: 'safe_mode_disabled' }
    })
    expect(watchers[0].active).toBe(false)
    expect((await preferences.read('current'))?.approvedRealRoot).toBe(build)
  })
})
