import { afterEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  requireImpl: vi.fn<(specifier: string) => unknown>()
}))

vi.mock('../../../shared/runtime/install-sibling-require', () => ({
  installSiblingRequire: () => state.requireImpl
}))

const SELF_CREATED_AT_MS = 1_700_000_000_123

function baseAddon(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ProcessDataFlag: { None: 0, CommandLine: 2, CreationTime: 4 },
    supportedProcessDataFlags: 1 | 2 | 4,
    getAllProcesses: (callback: (rows: unknown[]) => void) => {
      callback([
        {
          pid: process.pid,
          ppid: process.ppid,
          name: 'node.exe',
          creationTimeMs: SELF_CREATED_AT_MS
        }
      ])
    },
    getProcessCreationTime: (pid: number) => (pid === process.pid ? SELF_CREATED_AT_MS : undefined),
    getSnapshotProcessCreationTime: (pid: number) =>
      pid === process.pid ? SELF_CREATED_AT_MS : undefined,
    ...overrides
  }
}

async function loadPreflight(nativeModule: unknown) {
  vi.resetModules()
  state.requireImpl.mockReset()
  state.requireImpl.mockImplementation((specifier) => {
    if (specifier === '@vscode/windows-process-tree') {
      return nativeModule
    }
    throw new Error(`unexpected specifier: ${specifier}`)
  })
  return await import('./orcad-runtime-native-preflight')
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('preflightOrcadNativeRuntime Windows process identity', () => {
  it('b3_preflight_rejects_stale_addon: rejects an older Windows addon that lacks probeSnapshotProcess', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    const { preflightOrcadNativeRuntime } = await loadPreflight(baseAddon())

    await expect(preflightOrcadNativeRuntime({ nativeFeatures: false })).rejects.toThrow(
      /atomic snapshot probes/
    )
  })

  it('rejects when probeSnapshotProcess does not return present with a valid positive creationTimeMs for self', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    const invalidResponses: unknown[] = [
      { status: 'absent' },
      { status: 'unavailable' },
      { status: 'present' },
      { status: 'present', creationTimeMs: 0 },
      { status: 'present', creationTimeMs: -1 },
      { status: 'present', creationTimeMs: Number.NaN },
      { status: 'present', creationTimeMs: Number.POSITIVE_INFINITY },
      { status: 'present', creationTimeMs: Number.MAX_SAFE_INTEGER }
    ]

    for (const response of invalidResponses) {
      const { preflightOrcadNativeRuntime } = await loadPreflight(
        baseAddon({ probeSnapshotProcess: () => response })
      )
      await expect(preflightOrcadNativeRuntime({ nativeFeatures: false })).rejects.toThrow(
        /atomic snapshot probes/
      )
    }
  })

  it('passes when probeSnapshotProcess returns present with a valid creationTimeMs for self', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    const { preflightOrcadNativeRuntime } = await loadPreflight(
      baseAddon({
        probeSnapshotProcess: (pid: number) =>
          pid === process.pid
            ? { status: 'present', creationTimeMs: SELF_CREATED_AT_MS }
            : { status: 'absent' }
      })
    )

    await expect(preflightOrcadNativeRuntime({ nativeFeatures: false })).resolves.toBeUndefined()
  })
})
