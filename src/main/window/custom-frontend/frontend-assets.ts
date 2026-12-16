import { extname } from 'node:path'
import {
  inspectFrontendRoot,
  isSafeFrontendSegment,
  isSameFile,
  MAX_FRONTEND_ASSET_BYTES,
  readVerifiedFrontendFile,
  resolveFrontendFile
} from './frontend-source'
import { CUSTOM_FRONTEND_RESCUE_CSP, renderCustomFrontendRescuePage } from './frontend-pages'
import { CUSTOM_FRONTEND_ORIGIN, isCustomFrontendEntryUrl } from './types'
import { getFrontendDocument, isCustomFrontendSafeMode } from './frontend-document-state'

export const CUSTOM_FRONTEND_CSP = [
  "default-src 'none'",
  "base-uri 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob: http: https: orca-media: orca-preview: orca-jira-image: orca-plugin-image: orca-connector-avatar:",
  "media-src 'self' blob: data: orca-media: orca-plugin-image:",
  "connect-src 'self' blob: data: http: https: ws: wss:",
  "worker-src 'self' blob:"
].join('; ')

const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.cjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.wasm', 'application/wasm'],
  ['.svg', 'image/svg+xml'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
  ['.ico', 'image/x-icon'],
  ['.avif', 'image/avif'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.ttf', 'font/ttf'],
  ['.otf', 'font/otf'],
  ['.map', 'application/json; charset=utf-8'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.pdf', 'application/pdf']
])

export type CustomFrontendRequestContext = {
  readonly approvedRealRoot: string
  readonly isMainDocument: boolean
  readonly locale?: string
  readonly isCurrent: () => boolean
}

function parseRequestPath(url: string): string[] | null {
  const prefix = `${CUSTOM_FRONTEND_ORIGIN}/`
  // URL constructors normalize dot segments before the service can reject them.
  if (!url.startsWith(prefix)) {
    return null
  }
  try {
    const path = url.slice(prefix.length).split(/[?#]/, 1)[0]
    const segments = path.split('/').map((part) => decodeURIComponent(part))
    if (
      segments.some((part) => !isSafeFrontendSegment(part) || part.includes('%')) ||
      segments[0].toLowerCase() === '__orca_rescue'
    ) {
      return null
    }
    return segments
  } catch {
    return null
  }
}

function responseHeaders(csp: string): Record<string, string> {
  return {
    'Cache-Control': 'no-store',
    'Content-Security-Policy': csp,
    'X-Content-Type-Options': 'nosniff'
  }
}

export async function serveCustomFrontendRequest(
  { url, method }: Pick<Request, 'url' | 'method'>,
  context: CustomFrontendRequestContext | null
): Promise<Response> {
  const head = method === 'HEAD'
  const notFound = () =>
    new Response(null, { status: 404, headers: responseHeaders(CUSTOM_FRONTEND_RESCUE_CSP) })
  const segments = parseRequestPath(url)
  if (!segments || !context?.isCurrent()) {
    return notFound()
  }
  if (method !== 'GET' && !head) {
    return new Response(null, {
      status: 405,
      headers: { ...responseHeaders(CUSTOM_FRONTEND_RESCUE_CSP), Allow: 'GET, HEAD' }
    })
  }

  const { approvedRealRoot } = context
  try {
    const root = await inspectFrontendRoot(approvedRealRoot, approvedRealRoot)
    const file = root.ok ? await resolveFrontendFile(root, segments) : null
    if (file && root.ok) {
      const { bytes, size } = await readVerifiedFrontendFile(
        file,
        MAX_FRONTEND_ASSET_BYTES,
        head,
        async () => {
          const current = await inspectFrontendRoot(approvedRealRoot, approvedRealRoot)
          return current.ok && isSameFile(current.stats, root.stats)
            ? resolveFrontendFile(current, segments)
            : null
        }
      )
      if (!context.isCurrent()) {
        return notFound()
      }
      const extension = extname(segments.at(-1) ?? '').toLowerCase()
      return new Response(bytes, {
        headers: {
          ...responseHeaders(CUSTOM_FRONTEND_CSP),
          'Content-Length': String(size),
          'Content-Type': MIME_TYPES.get(extension) ?? 'application/octet-stream'
        }
      })
    }
  } catch {
    // Unreadable assets stay opaque; only the authorized entry gets a recovery page.
  }

  if (!context.isCurrent() || !context.isMainDocument || !isCustomFrontendEntryUrl(url)) {
    return notFound()
  }
  return customFrontendRescueResponse(approvedRealRoot, head, context.locale)
}

export function serveActiveFrontendRequest(
  request: Request,
  document: ReturnType<typeof getFrontendDocument>,
  directory: string | null
): Promise<Response> {
  // The default-session guard admits the entry URL only as a main-frame request.
  const isMainDocument = isCustomFrontendEntryUrl(request.url)
  const isCurrent = () => !isCustomFrontendSafeMode() && document === getFrontendDocument()
  if (
    document?.mode === 'unavailable' &&
    isCurrent() &&
    isMainDocument &&
    (request.method === 'GET' || request.method === 'HEAD')
  ) {
    return Promise.resolve(customFrontendRescueResponse(directory ?? '', request.method === 'HEAD'))
  }
  return serveCustomFrontendRequest(
    request,
    document?.approvedRealRoot
      ? { approvedRealRoot: document.approvedRealRoot, isMainDocument, isCurrent }
      : null
  )
}

function customFrontendRescueResponse(directory: string, head: boolean, locale?: string): Response {
  return new Response(head ? null : renderCustomFrontendRescuePage(directory, locale), {
    status: 503,
    headers: {
      ...responseHeaders(CUSTOM_FRONTEND_RESCUE_CSP),
      'Content-Type': 'text/html; charset=utf-8'
    }
  })
}
