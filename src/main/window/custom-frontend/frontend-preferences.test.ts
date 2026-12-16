import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCustomFrontendPreferences } from './frontend-preferences'

let userData: string
let path: string

beforeEach(async () => {
  userData = await realpath(await mkdtemp(join(tmpdir(), 'orca-frontend-prefs-')))
  path = join(userData, 'custom-frontend.json')
})

afterEach(async () => rm(userData, { recursive: true, force: true }))

describe('frontend preference persistence', () => {
  const first = { approvedRealRoot: '/build/a', approvedAt: 1000, version: 1 } as const
  const second = { approvedRealRoot: '/build/b', approvedAt: 2000, version: 1 } as const

  it('reads and writes through the platform spelling of an existing userData directory', async () => {
    const directory = join(userData, 'ProfileRoot')
    await mkdir(directory)
    const alias =
      process.platform === 'win32'
        ? `${join(userData, 'profileroot').replaceAll('\\', '/')}/`
        : `${directory}${sep}`
    const store = createCustomFrontendPreferences(alias)
    expect(await store.read('one')).toBeNull()
    await store.save('one', first)
    expect(await createCustomFrontendPreferences(directory).read('one')).toEqual(first)
    await store.clear('one')
    expect(await store.read('one')).toBeNull()
  })

  it('treats absent userData as empty and creates it on the first save', async () => {
    const directory = join(userData, 'new-install', 'profile')
    const store = createCustomFrontendPreferences(directory)
    expect(await store.read('one')).toBeNull()
    await store.clear('one')
    await expect(stat(directory)).rejects.toMatchObject({ code: 'ENOENT' })
    await store.save('one', first)
    expect(await createCustomFrontendPreferences(directory).read('one')).toEqual(first)
  })

  it('refuses to read or modify another directory after pinning userData', async () => {
    const directory = join(userData, 'profile')
    const previous = join(userData, 'previous')
    const replacement = join(userData, 'replacement')
    await Promise.all([mkdir(directory), mkdir(replacement)])
    const store = createCustomFrontendPreferences(directory)
    const other = createCustomFrontendPreferences(replacement)
    await Promise.all([store.save('one', first), other.save('one', second)])
    await rename(directory, previous)
    await symlink(replacement, directory, 'junction')
    await expect(store.read('one')).rejects.toThrow('Frontend preferences directory changed')
    await expect(store.save('one', first)).rejects.toThrow('Frontend preferences directory changed')
    await expect(store.clear('one')).rejects.toThrow('Frontend preferences directory changed')
    expect(await other.read('one')).toEqual(second)
    expect(await createCustomFrontendPreferences(previous).read('one')).toEqual(first)
  })

  it('preserves approval and clear operations for independent profiles across concurrent saves', async () => {
    const store = createCustomFrontendPreferences(userData)
    await Promise.all([store.save('one', first), store.save('__proto__', second)])
    const reopened = createCustomFrontendPreferences(userData)
    expect(await reopened.read('one')).toEqual(first)
    expect(await reopened.read('__proto__')).toEqual(second)
    expect(await reopened.read('constructor')).toBeNull()
    await reopened.clear('one')
    expect(await store.read('one')).toBeNull()
    expect(await store.read('__proto__')).toEqual(second)
  })

  it.each([
    ['corrupt JSON', '{broken'],
    ['a future schema', '{"version":99,"profiles":{}}'],
    ['an oversized file', '{"version":1,"profiles":{}}'.padEnd(65_537)]
  ])('fails closed and preserves %s', async (_description, payload) => {
    await writeFile(path, payload)
    const store = createCustomFrontendPreferences(userData)
    await expect(store.read('one')).rejects.toThrow()
    await expect(store.save('one', first)).rejects.toThrow()
    await expect(store.clear('one')).rejects.toThrow()
    expect(await readFile(path, 'utf8')).toBe(payload)
  })

  it('leaves a hard-linked preference file and its other name untouched', async () => {
    const target = join(userData, 'linked.json')
    const payload = '{"version":1,"profiles":{}}'
    await writeFile(target, payload)
    await link(target, path)
    const store = createCustomFrontendPreferences(userData)
    await expect(store.read('one')).rejects.toThrow()
    await expect(store.save('one', first)).rejects.toThrow()
    expect(await readFile(path, 'utf8')).toBe(payload)
    expect(await readFile(target, 'utf8')).toBe(payload)
  })

  it('fails closed on a junction at the preference path and leaves it in place', async () => {
    const target = join(userData, 'linked-directory')
    await mkdir(target)
    await symlink(target, path, 'junction')
    const store = createCustomFrontendPreferences(userData)
    await expect(store.read('one')).rejects.toThrow()
    await expect(store.save('one', first)).rejects.toThrow()
    expect(await realpath(path)).toBe(target)
  })
})
