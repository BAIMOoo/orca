import { randomUUID } from 'node:crypto'
import { USAGE_DASHBOARD_PROVIDERS } from '../../../shared/usage-dashboard/constants'
import type {
  UsageDashboardSyncReply,
  UsageDashboardSyncRequest
} from '../../../shared/usage-dashboard/sync-types'

const TARGET_BYTES = 255 * 1024
const HARD_BYTES = 384 * 1024
const PAGE_TTL_MS = 60_000
const MAX_PAGES = 64

type Page = {
  reply: UsageDashboardSyncReply
  binding: string
  expires: number
}

function binding(request: UsageDashboardSyncRequest, caller: string) {
  const providers = request.providers === 'all' ? USAGE_DASHBOARD_PROVIDERS : request.providers
  return JSON.stringify([caller, [...request.scopes].sort(), [...providers].sort()])
}

function bytes(reply: UsageDashboardSyncReply) {
  return Buffer.byteLength(JSON.stringify(reply), 'utf8')
}

export class DashboardSyncPages {
  private readonly pages = new Map<string, Page>()

  constructor(
    private readonly targetBytes = TARGET_BYTES,
    private readonly hardBytes = HARD_BYTES,
    private readonly now = Date.now
  ) {}

  clear() {
    this.pages.clear()
  }

  read(request: UsageDashboardSyncRequest, caller: string, epoch?: string) {
    this.expire()
    const page = request.pageToken && this.pages.get(request.pageToken)
    if (page && page.binding === binding(request, caller) && page.reply.epoch === epoch) {
      return page.reply
    }
    return undefined
  }

  split(
    request: UsageDashboardSyncRequest,
    caller: string,
    reply: UsageDashboardSyncReply,
    invalidToken = false
  ) {
    this.expire()
    if (bytes(reply) <= this.targetBytes) {
      return reply
    }
    const base = { ...reply, replace: [], nextPage: randomUUID() }
    const pages: UsageDashboardSyncReply[] = []
    let current: UsageDashboardSyncReply = base
    for (const block of reply.replace) {
      const single = { ...base, replace: [block] }
      if (bytes(single) > this.hardBytes) {
        // A v2 block is indivisible. Advertise the gap without truncating its accounting.
        base.state = current.state = invalidToken ? 'reset' : 'partial'
        base.manifest = current.manifest = base.manifest.filter(
          (entry) => entry.scope !== block.scope || entry.provider !== block.provider
        )
        continue
      }
      const combined = { ...current, replace: [...current.replace, block] }
      if (current.replace.length && bytes(combined) > this.targetBytes) {
        pages.push(current)
        current = single
      } else {
        current = combined
      }
    }
    pages.push(current)
    const expires = this.now() + PAGE_TTL_MS
    const scopeBinding = binding(request, caller)
    let token: string | undefined
    for (let index = pages.length - 1; index >= 0; index--) {
      const page = pages[index]
      page.state = base.state
      page.manifest = base.manifest
      page.nextPage = token
      page.remove = index === 0 ? base.remove : []
      if (index === 0) {
        break
      }
      token = randomUUID()
      this.pages.set(token, { reply: page, binding: scopeBinding, expires })
    }
    while (this.pages.size > MAX_PAGES) {
      this.pages.delete(this.pages.keys().next().value!)
    }
    return pages[0]
  }

  private expire() {
    const now = this.now()
    for (const [key, page] of this.pages) {
      if (page.expires <= now) {
        this.pages.delete(key)
      }
    }
  }
}
