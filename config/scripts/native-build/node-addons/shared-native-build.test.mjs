import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { checkNativeBuildDirArtifacts, ensureSharedNativeBuild } from './shared-native-build.mjs'
import { nativeBuildEntryDir } from './native-build-entry.cjs'

const roots = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

const PE_ARCH = { x64: 0x8664, arm64: 0xaa64 }

const REQUIRED_MARKERS = [
  'spawnOutsideJob',
  'createKillOnCloseJob',
  'releaseJob',
  'spawnSuspendedInJob',
  'windows process walk stopped before the end of the list',
  'NtQuerySystemInformation',
  'getSnapshotProcessCreationTime',
  'probeSnapshotProcess'
]

function writeFakeAddon(path, { arch = 'arm64', omit = null, includeFlaggedImport = false } = {}) {
  const header = Buffer.alloc(0x48)
  header.write('MZ', 0, 'latin1')
  header.writeUInt32LE(0x40, 0x3c)
  header.write('PE\0\0', 0x40, 'latin1')
  header.writeUInt16LE(PE_ARCH[arch], 0x44)
  const markers = REQUIRED_MARKERS.filter((marker) => marker !== omit)
  if (includeFlaggedImport) {
    markers.push('ReadProcessMemory')
  }
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, Buffer.concat([header, Buffer.from(markers.join('\0'), 'latin1')]))
}

function makeTempDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  roots.push(dir)
  return dir
}

describe('checkNativeBuildDirArtifacts for @vscode/windows-process-tree', () => {
  it('rejects a cross-arch Windows addon lacking probeSnapshotProcess', () => {
    const dir = makeTempDir('shared-native-build-stale-')
    writeFakeAddon(join(dir, 'windows_process_tree.node'), {
      arch: 'arm64',
      omit: 'probeSnapshotProcess'
    })

    expect(
      checkNativeBuildDirArtifacts('@vscode/windows-process-tree', dir, {
        platform: 'win32',
        arch: 'arm64'
      })
    ).toMatch(/probeSnapshotProcess/)
  })

  it('rejects wrong PE architecture or unpatched ReadProcessMemory import', () => {
    const wrongArchDir = makeTempDir('shared-native-build-arch-')
    writeFakeAddon(join(wrongArchDir, 'windows_process_tree.node'), { arch: 'x64' })
    expect(
      checkNativeBuildDirArtifacts('@vscode/windows-process-tree', wrongArchDir, {
        platform: 'win32',
        arch: 'arm64'
      })
    ).toMatch(/not arm64/)

    const unpatchedDir = makeTempDir('shared-native-build-unpatched-')
    writeFakeAddon(join(unpatchedDir, 'windows_process_tree.node'), {
      arch: 'arm64',
      includeFlaggedImport: true
    })
    expect(
      checkNativeBuildDirArtifacts('@vscode/windows-process-tree', unpatchedDir, {
        platform: 'win32',
        arch: 'arm64'
      })
    ).toMatch(/ReadProcessMemory/)
  })

  it('accepts a cross-arch Windows addon carrying all required patch markers', () => {
    const dir = makeTempDir('shared-native-build-ok-')
    writeFakeAddon(join(dir, 'windows_process_tree.node'), { arch: 'arm64' })

    expect(
      checkNativeBuildDirArtifacts('@vscode/windows-process-tree', dir, {
        platform: 'win32',
        arch: 'arm64'
      })
    ).toBeNull()
  })

  it('refuses to reuse a stale cached cross-arch addon in ensureSharedNativeBuild and reuses a complete one', () => {
    const packageDir = makeTempDir('shared-native-pkg-')
    const target = { platform: 'win32', arch: 'arm64' }
    const entryDir = nativeBuildEntryDir(packageDir, '@vscode/windows-process-tree', target)
    const checkBuildDir = (dir) =>
      checkNativeBuildDirArtifacts('@vscode/windows-process-tree', dir, target)

    // Complete cross-arch build is reused without compiling.
    writeFakeAddon(join(entryDir, 'windows_process_tree.node'), { arch: 'arm64' })
    const reuseLogs = []
    expect(
      ensureSharedNativeBuild({
        moduleName: '@vscode/windows-process-tree',
        packageDir,
        ...target,
        checkBuildDir,
        log: (msg) => reuseLogs.push(msg)
      })
    ).toEqual({ entryDir, built: false })
    expect(reuseLogs.some((line) => line.includes('Reusing the shared'))).toBe(true)

    // Stale cross-arch build lacking probeSnapshotProcess is rejected and triggers rebuild path.
    writeFakeAddon(join(entryDir, 'windows_process_tree.node'), {
      arch: 'arm64',
      omit: 'probeSnapshotProcess'
    })
    const staleLogs = []
    expect(() =>
      ensureSharedNativeBuild({
        moduleName: '@vscode/windows-process-tree',
        packageDir,
        ...target,
        checkBuildDir,
        log: (msg) => staleLogs.push(msg)
      })
    ).toThrow()
    expect(
      staleLogs.some(
        (line) => line.includes('probeSnapshotProcess') && line.includes('replacing it')
      )
    ).toBe(true)
  })
})
