import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { validateFrontendSource } from './frontend-source'

let sandbox: string
let build: string

beforeEach(async () => {
  sandbox = await mkdtemp(join(tmpdir(), 'orca-frontend-source-'))
  build = join(sandbox, 'build')
  await mkdir(build)
})

afterEach(async () => rm(sandbox, { recursive: true, force: true }))

describe('local frontend approval', () => {
  it.each([
    '.',
    'C:build',
    '\\\\wsl.localhost\\Ubuntu\\build',
    '//server/share',
    '\\\\?\\C:\\build'
  ])('rejects non-local path %s', async (directory) => {
    expect(await validateFrontendSource(directory)).toEqual({
      ok: false,
      errorCode: 'untrusted_location'
    })
  })

  it('requires a regular index file', async () => {
    await mkdir(join(build, 'index.html'))
    expect(await validateFrontendSource(build)).toEqual({
      ok: false,
      errorCode: 'missing_index_html'
    })
  })

  it('rejects a previously approved directory replaced by a directory link', async () => {
    await writeFile(join(build, 'index.html'), '<main>Approved</main>')
    const approved = await validateFrontendSource(build)
    expect(approved.ok).toBe(true)
    if (!approved.ok) {
      throw new Error('Could not approve the fixture')
    }
    const replacement = join(sandbox, 'replacement')
    await mkdir(replacement)
    await writeFile(join(replacement, 'index.html'), '<main>Unapproved</main>')
    await rm(build, { recursive: true })
    await symlink(replacement, build, 'junction')
    expect(
      await validateFrontendSource(approved.approvedRealRoot, approved.approvedRealRoot)
    ).toEqual({
      ok: false,
      errorCode: 'realpath_changed'
    })
  })
})
