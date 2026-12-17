import { afterEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  requireImpl: vi.fn<(specifier: string) => unknown>()
}))

vi.mock('../../shared/runtime/install-sibling-require', () => ({
  installSiblingRequire: () => state.requireImpl
}))

async function loadTable(nativeModule: unknown) {
  vi.resetModules()
  state.requireImpl.mockReset()
  state.requireImpl.mockImplementation((specifier) => {
    if (specifier === '@vscode/windows-process-tree') {
      if (nativeModule instanceof Error) {
        throw nativeModule
      }
      return nativeModule
    }
    throw new Error(`unexpected specifier: ${specifier}`)
  })
  return await import('./windows-process-table')
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('probeWindowsProcessSnapshot', () => {
  it('returns present with creationTimeMs when the atomic snapshot probe finds the target PID', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    const { probeWindowsProcessSnapshot } = await loadTable({
      ProcessDataFlag: { None: 0, CommandLine: 2, CreationTime: 4 },
      getAllProcesses: vi.fn(),
      probeSnapshotProcess: (pid: number) =>
        pid === 717_492
          ? { status: 'present' as const, creationTimeMs: 1_700_000_000_123 }
          : { status: 'absent' as const }
    })

    expect(probeWindowsProcessSnapshot(717_492)).toEqual({
      kind: 'present',
      creationTimeMs: 1_700_000_000_123
    })
  })

  it('returns absent when the single self-verified snapshot confirms the target PID is missing', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    const { probeWindowsProcessSnapshot } = await loadTable({
      ProcessDataFlag: { None: 0, CommandLine: 2, CreationTime: 4 },
      getAllProcesses: vi.fn(),
      probeSnapshotProcess: () => ({ status: 'absent' as const })
    })

    expect(probeWindowsProcessSnapshot(717_492)).toEqual({ kind: 'absent' })
  })

  it('keeps present with creationTimeMs=null when target is present but lacks a valid creationTimeMs', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    for (const badTime of [undefined, 0, -5, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const { probeWindowsProcessSnapshot } = await loadTable({
        ProcessDataFlag: { None: 0, CommandLine: 2, CreationTime: 4 },
        getAllProcesses: vi.fn(),
        probeSnapshotProcess: () => ({ status: 'present' as const, creationTimeMs: badTime })
      })

      expect(probeWindowsProcessSnapshot(4)).toEqual({ kind: 'present', creationTimeMs: null })
    }
  })

  it('fails closed as unavailable when the native probe reports unavailable, throws, returns malformed data, or the addon is missing', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    const brokenCases: unknown[] = [
      new Error('addon missing'),
      {
        ProcessDataFlag: { None: 0, CommandLine: 2, CreationTime: 4 },
        getAllProcesses: vi.fn(),
        probeSnapshotProcess: () => ({ status: 'unavailable' as const })
      },
      {
        ProcessDataFlag: { None: 0, CommandLine: 2, CreationTime: 4 },
        getAllProcesses: vi.fn(),
        probeSnapshotProcess: () => {
          throw new Error('native boom')
        }
      },
      {
        ProcessDataFlag: { None: 0, CommandLine: 2, CreationTime: 4 },
        getAllProcesses: vi.fn(),
        probeSnapshotProcess: () => undefined
      },
      {
        ProcessDataFlag: { None: 0, CommandLine: 2, CreationTime: 4 },
        getAllProcesses: vi.fn(),
        probeSnapshotProcess: () => ({ status: 'bogus' })
      },
      {
        ProcessDataFlag: { None: 0, CommandLine: 2, CreationTime: 4 },
        getAllProcesses: vi.fn(),
        probeSnapshotProcess: () => ({
          status: 'absent',
          creationTimeMs: 1_700_000_000_123
        })
      },
      {
        ProcessDataFlag: { None: 0, CommandLine: 2, CreationTime: 4 },
        getAllProcesses: vi.fn(),
        probeSnapshotProcess: () => ({
          status: 'absent',
          creationTimeMs: undefined
        })
      }
    ]

    for (const nativeModule of brokenCases) {
      const { probeWindowsProcessSnapshot } = await loadTable(nativeModule)
      expect(probeWindowsProcessSnapshot(717_492)).toEqual({ kind: 'unavailable' })
    }
  })

  it('b1_old_addon_fail_closed: returns unavailable on older binaries lacking probeSnapshotProcess even when getSnapshotProcessCreationTime exists', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    const { probeWindowsProcessSnapshot, readWindowsProcessCreationTime } = await loadTable({
      ProcessDataFlag: { None: 0, CommandLine: 2, CreationTime: 4 },
      getAllProcesses: vi.fn(),
      getProcessCreationTime: (pid: number) => (pid === 10 ? 1_700_000_000_010 : undefined),
      getSnapshotProcessCreationTime: (pid: number) => (pid === 100 ? 1_700_000_123_456 : undefined)
    })

    // Atomic EPERM probe must refuse older binaries completely (never fall back to unverified getter).
    expect(probeWindowsProcessSnapshot(10)).toEqual({ kind: 'unavailable' })
    expect(probeWindowsProcessSnapshot(100)).toEqual({ kind: 'unavailable' })
    expect(probeWindowsProcessSnapshot(717_492)).toEqual({ kind: 'unavailable' })

    // Both lock identity layers must stay fail-closed on Windows EPERM with an older binary,
    // while non-EPERM compatibility reads still work via handle-first + snapshot-getter fallback.
    const { compareOrcadProcessIdentity } =
      await import('../orcad/instance-lock/orcad-process-start-time')
    const { inspectProfileStateAccessProcess } =
      await import('../persistence/profile-state/access/profile-state-access-identity')

    expect(
      compareOrcadProcessIdentity(
        100,
        { startedAtMs: 1_700_000_000_000 },
        { platform: 'win32', permissionDenied: true }
      )
    ).toBe('unknown')
    expect(inspectProfileStateAccessProcess(100, { permissionDenied: true })).toEqual({
      status: 'unavailable'
    })
    expect(inspectProfileStateAccessProcess(100)).toEqual({
      status: 'present',
      identity: 'win32-creation-ms:1700000123456'
    })

    // Non-EPERM compatibility read keeps handle-first + optional snapshot-getter fallback.
    expect(readWindowsProcessCreationTime(10)).toBe(1_700_000_000_010)
    expect(readWindowsProcessCreationTime(100)).toBeNull()
    expect(readWindowsProcessCreationTime(10, { allowSnapshotFallback: true })).toBe(
      1_700_000_000_010
    )
    expect(readWindowsProcessCreationTime(100, { allowSnapshotFallback: true })).toBe(
      1_700_000_123_456
    )
    expect(readWindowsProcessCreationTime(717_492, { allowSnapshotFallback: true })).toBeNull()
  })

  it('returns unavailable off win32 or for invalid PIDs', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux')
    const { probeWindowsProcessSnapshot } = await loadTable({
      ProcessDataFlag: { None: 0, CommandLine: 2, CreationTime: 4 },
      getAllProcesses: vi.fn(),
      probeSnapshotProcess: () => ({ status: 'absent' as const })
    })
    expect(probeWindowsProcessSnapshot(process.pid)).toEqual({ kind: 'unavailable' })

    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    for (const invalid of [0, -1, 1.5, Number.NaN, 0x1_0000_0000]) {
      expect(probeWindowsProcessSnapshot(invalid)).toEqual({ kind: 'unavailable' })
    }
  })

  it('forwards probeSnapshotProcess through the staged bare relay addon adapter', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    vi.resetModules()
    state.requireImpl.mockReset()
    state.requireImpl.mockImplementation((specifier) => {
      if (specifier === '@vscode/windows-process-tree') {
        throw new Error('npm package absent on relay')
      }
      if (specifier === './windows-process-tree.node') {
        return {
          getProcessList: vi.fn(),
          probeSnapshotProcess: (pid: number) =>
            pid === 717_492 ? { status: 'absent' as const } : { status: 'unavailable' as const }
        }
      }
      throw new Error(`unexpected specifier: ${specifier}`)
    })
    const { probeWindowsProcessSnapshot } = await import('./windows-process-table')

    expect(probeWindowsProcessSnapshot(717_492)).toEqual({ kind: 'absent' })
  })
})
