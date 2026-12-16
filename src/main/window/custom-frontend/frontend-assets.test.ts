import { link, mkdir, mkdtemp, realpath, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { serveCustomFrontendRequest } from './frontend-assets'
import { getRescueActionForUrl, renderCustomFrontendRescuePage } from './frontend-pages'

let sandbox: string
let root: string
const origin = 'orca-ui://app'

beforeEach(async () => {
  sandbox = await realpath(await mkdtemp(join(tmpdir(), 'orca-frontend-assets-')))
  root = join(sandbox, 'build & assets')
  await mkdir(join(root, 'assets'), { recursive: true })
})

afterEach(async () => rm(sandbox, { recursive: true, force: true }))

function request(path: string, isMainDocument = false, method = 'GET') {
  return serveCustomFrontendRequest(
    { url: `${origin}${path}`, method },
    { approvedRealRoot: root, isMainDocument, isCurrent: () => true }
  )
}

describe('authorized static assets', () => {
  it('serves the entry and JS with the enforced security headers and matching MIME', async () => {
    await writeFile(join(root, 'index.html'), '<main>Build</main>')
    await writeFile(join(root, 'assets', 'app.js'), 'export {}')
    const [document, script, head] = await Promise.all([
      request('/index.html?build=2#settings', true),
      request('/assets/app.js'),
      request('/assets/app.js', false, 'HEAD')
    ])
    expect(document.status).toBe(200)
    expect(document.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(await document.text()).toBe('<main>Build</main>')
    expect(script.status).toBe(200)
    expect(script.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(await script.text()).toBe('export {}')
    for (const response of [document, script, head]) {
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(response.headers.get('x-content-type-options')).toBe('nosniff')
      expect(response.headers.get('content-security-policy')).toContain("script-src 'self'")
    }
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe('9')
    expect(await head.text()).toBe('')
  })

  it('admits Orca resource schemes while restricting script and local file access', async () => {
    await writeFile(join(root, 'index.html'), '<main>Build</main>')
    const response = await request('/index.html', true)
    expect(response.status).toBe(200)
    const policy = response.headers.get('content-security-policy') ?? ''
    expect(policy.split('; ')).toEqual(
      expect.arrayContaining([
        "default-src 'none'",
        "base-uri 'none'",
        "object-src 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
        "script-src 'self' 'wasm-unsafe-eval'",
        "img-src 'self' data: blob: http: https: orca-media: orca-preview: orca-jira-image: orca-plugin-image: orca-connector-avatar:",
        "media-src 'self' blob: data: orca-media: orca-plugin-image:",
        "connect-src 'self' blob: data: http: https: ws: wss:",
        "font-src 'self' data:"
      ])
    )
    expect(policy).not.toContain('file:')
  })

  it.each([
    '/%2e%2e/secret.txt',
    '/../secret.txt',
    '/assets%2fapp.js',
    '/assets%5capp.js',
    '/assets\\app.js',
    '/%252e%252e/secret.txt',
    '/%00',
    '/%',
    '/assets/./app.js',
    '/assets//app.js',
    '/assets/app.js.',
    '/assets/app.js%20',
    '/assets/app.js:stream',
    '/assets/NUL.txt',
    '/assets/COM%C2%B9.txt',
    '/assets/build.asar/file.js',
    '/assets/missing.js',
    '/__orca_rescue/retry',
    '/assets'
  ])('fails closed for asset path %s', async (path) => {
    await writeFile(join(sandbox, 'secret.txt'), 'Private')
    await writeFile(join(root, 'assets', 'app.js'), 'export {}')
    const response = await request(path)
    expect(response.status).toBe(404)
    expect(await response.text()).toBe('')
  })

  it('denies linked ancestors and hardlinks into a sibling directory', async () => {
    const outside = join(sandbox, 'build & assets-private')
    await mkdir(outside)
    const secret = join(outside, 'secret.txt')
    await writeFile(secret, 'Private')
    await symlink(outside, join(root, 'linked'), 'junction')
    await link(secret, join(root, 'hardlink.txt'))
    for (const path of ['/linked/secret.txt', '/hardlink.txt']) {
      const response = await request(path)
      expect(response.status).toBe(404)
      expect(await response.text()).toBe('')
    }
  })

  it('rejects other authorities and methods', async () => {
    const context = { approvedRealRoot: root, isMainDocument: true, isCurrent: () => true }
    for (const url of [
      'orca-ui://evil/index.html',
      'orca-ui://app:80/index.html',
      'orca-ui://app@host/index.html'
    ]) {
      expect((await serveCustomFrontendRequest({ url, method: 'GET' }, context)).status).toBe(404)
    }
    expect((await request('/index.html', true, 'POST')).status).toBe(405)
  })

  it('refuses files beyond the byte budget before serving HEAD or GET', async () => {
    const large = join(root, 'assets', 'large.js')
    await writeFile(large, '')
    await truncate(large, 67_108_865)
    expect((await request('/assets/large.js')).status).toBe(404)
    expect((await request('/assets/large.js', false, 'HEAD')).status).toBe(404)
  })

  it('limits the static 503 recovery page to the exact entry document', async () => {
    const response = await request('/index.html', true)
    expect(response.status).toBe(503)
    expect(response.headers.get('content-security-policy')).toContain("script-src 'none'")
    const html = await response.text()
    expect(html).toContain('build &amp; assets')
    expect(html).not.toContain('<script')
    expect(html).toContain('href="orca-ui://app/__orca_rescue/restore"')
    expect(html).toContain('href="orca-ui://app/__orca_rescue/retry"')
    expect((await request('/index.html')).status).toBe(404)
    expect((await request('/assets/missing.js', true)).status).toBe(404)
  })

  it('escapes markup and accepts only literal rescue navigation URLs', () => {
    const html = renderCustomFrontendRescuePage(`<script>"'&</script>`, 'zh-CN')
    expect(html).toContain('&lt;script&gt;&quot;&#39;&amp;&lt;/script&gt;')
    expect(html).not.toContain('<script>')
    expect(getRescueActionForUrl('orca-ui://app/__orca_rescue/restore')).toBe('restore')
    expect(getRescueActionForUrl('orca-ui://app/__orca_rescue/retry')).toBe('retry')
    expect(getRescueActionForUrl('orca-ui://app/__orca_rescue/retry?redirect=1')).toBeNull()
    expect(getRescueActionForUrl('orca-ui://app:80/__orca_rescue/restore')).toBeNull()
  })

  it('drops an asset response if navigation revokes the captured epoch during I/O', async () => {
    await writeFile(join(root, 'assets', 'app.js'), 'export {}')
    let current = true
    const pending = serveCustomFrontendRequest(
      { url: 'orca-ui://app/assets/app.js', method: 'GET' },
      { approvedRealRoot: root, isMainDocument: false, isCurrent: () => current }
    )
    current = false
    expect((await pending).status).toBe(404)
  })
})
