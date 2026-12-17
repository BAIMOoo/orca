import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import cache from './generate-node-compile-cache.cjs'
import cleanup from './prune-friend-native-build-files.cjs'

afterEach(() => vi.unstubAllEnvs())

it('drops packaged native build intermediates and compile cache while preserving runtime files and linked directories', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-friend-package-'))
  try {
    const resourcesDir = join(root, 'resources')
    const external = join(root, 'external')
    const modules = join(resourcesDir, 'node_modules')
    const removed = [
      'node-pty/build/config.gypi',
      'node-pty/build/Release/obj/pty.tlog/link.command.1.tlog',
      '@vscode/windows-process-tree/build/Release/pty.pdb',
      '@orca/windows-registry/build/registry.vcxproj.filters',
      '@orca/windows-registry/build/registry.vcxproj',
      '@orca/windows-registry/build/Release/registry.lib',
      '@orca/windows-registry/build/Release/registry.exp',
      '@orca/windows-registry/build/Release/registry.obj',
      '@orca/windows-registry/build/Release/obj/registry.node.recipe',
      '@orca/windows-registry/build/Release/obj/registry.tlog/registry.lastbuildstate',
      '@orca/windows-registry/build/binding.sln',
      '@orca/windows-registry/build/.forge-meta',
      '@vscode/windows-process-tree/build/Release/obj/tree.iobj',
      '@vscode/windows-process-tree/build/Release/obj/tree.ipdb',
      '@vscode/windows-process-tree/build/Release/obj/tree.nativecodeanalysis.sarif',
      '@vscode/windows-process-tree/build/Release/obj/tree.nativecodeanalysis.xml',
      '@vscode/windows-process-tree/build/Release/obj/tree.lastcodeanalysissucceeded'
    ].map((file) => join(modules, file))
    const preserved = [
      'node-pty/build/Release/pty.node',
      'node-pty/build/Release/conpty/conpty.dll',
      'node-pty/build/Release/conpty/OpenConsole.exe',
      'node-pty/build/Release/driver.vcxproj.js',
      'node-pty/build/Release/driver.json',
      'node-pty/build/Release/local/driver.nativecodeanalysis.json',
      '@orca/windows-registry/build/LICENSE',
      '@orca/windows-registry/keep.lib',
      'other/build/keep.pdb'
    ]
      .map((file) => join(modules, file))
      .concat(join(external, 'keep.pdb'))
    for (const file of [...removed, ...preserved]) {
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, 'fixture')
    }
    const linkedDir = join(modules, 'node-pty', 'build', 'external.tlog')
    await symlink(external, linkedDir, 'junction')

    cleanup.pruneFriendNativeBuildFiles(resourcesDir)
    for (const file of removed) {
      await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' })
    }
    for (const file of preserved) {
      expect(await readFile(file, 'utf8')).toBe('fixture')
    }
    for (const dir of [
      'node-pty/build/Release/obj',
      '@orca/windows-registry/build/Release/obj',
      '@vscode/windows-process-tree/build/Release/obj'
    ]) {
      await expect(lstat(join(modules, dir))).rejects.toMatchObject({ code: 'ENOENT' })
    }
    expect((await lstat(linkedDir)).isSymbolicLink()).toBe(true)

    const cacheDir = join(resourcesDir, 'node-compile-cache')
    await mkdir(cacheDir)
    await writeFile(join(cacheDir, 'stale'), 'fixture')
    vi.stubEnv('ORCA_FRIEND_EDITION', '1')
    expect(
      await cache.generateNodeCompileCache({
        appOutDir: root,
        resourcesDir,
        platform: process.platform,
        arch: process.arch,
        productFilename: 'unavailable',
        executableName: 'unavailable'
      })
    ).toEqual({ skipped: true })
    await expect(readFile(join(cacheDir, 'stale'))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
