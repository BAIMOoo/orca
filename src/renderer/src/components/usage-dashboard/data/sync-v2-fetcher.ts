import type {
  UsageDashboardManifestEntry,
  UsageDashboardPublication,
  UsageDashboardReportBlock,
  UsageDashboardSyncReply,
  UsageDashboardSyncRequest
} from '../../../../../shared/usage-dashboard/sync-types'
import { blockKey, type UsageDashboardV2HostData } from './types'

const MAX_SYNC_PAGES = 16
const MAX_ATOMIC_RESET_RETRIES = 2

export type AtomicV2SyncResult =
  | { readonly status: 'fenced' }
  | {
      readonly status: 'applied'
      readonly state: UsageDashboardSyncReply['state']
      readonly publication: Omit<UsageDashboardPublication, 'manifest'>
      readonly manifest: Map<string, UsageDashboardManifestEntry>
      readonly blocks: Map<string, UsageDashboardReportBlock>
      readonly replacedBlocks: UsageDashboardReportBlock[]
      readonly removedKeys: string[]
      readonly job: UsageDashboardSyncReply['job']
      readonly verifiedAtMs: number
      readonly observedAtMs: number
    }

function extractPublication(
  reply: UsageDashboardSyncReply
): Omit<UsageDashboardPublication, 'manifest'> {
  return {
    epoch: reply.epoch,
    revision: reply.revision,
    asOfMs: reply.asOfMs,
    indexedAtMs: reply.indexedAtMs,
    lastReconciledMs: reply.lastReconciledMs,
    zone: reply.zone,
    calendarVersion: reply.calendarVersion,
    pricingVersion: reply.pricingVersion,
    attributionVersion: reply.attributionVersion
  }
}

export function buildKnownSyncBaseline(
  v2: UsageDashboardV2HostData | null
): UsageDashboardSyncRequest['known'] | undefined {
  if (!v2 || !v2.publication.epoch || v2.publication.epoch === 'building') {
    return undefined
  }
  const blocks = [...v2.blocks.values()]
    .slice(0, 10)
    .map(({ scope, provider, version }) => ({ scope, provider, version }))
  return {
    epoch: v2.publication.epoch,
    revision: v2.publication.revision,
    blocks
  }
}

function maxObservedAtMs(
  manifest: readonly UsageDashboardManifestEntry[],
  fallbackMs: number
): number {
  let latest = 0
  for (const entry of manifest) {
    if (entry.observedAtMs > latest) {
      latest = entry.observedAtMs
    }
  }
  return latest > 0 ? latest : fallbackMs
}

/**
 * Fetches all `nextPage` pages for one `(epoch, revision)` publication before validating manifest
 * completeness and returning an atomic replacement map. Never installs partial pages.
 */
export async function fetchAtomicV2Sync(input: {
  readonly sendSync: (req: UsageDashboardSyncRequest) => Promise<UsageDashboardSyncReply | null>
  readonly baseRequest: Omit<UsageDashboardSyncRequest, 'known' | 'pageToken'>
  readonly existingV2: UsageDashboardV2HostData | null
  readonly isFenced: () => boolean
  readonly now: () => number
}): Promise<AtomicV2SyncResult | null> {
  const { sendSync, baseRequest, existingV2, isFenced, now } = input
  let useKnown = existingV2 !== null

  for (let attempt = 0; attempt <= MAX_ATOMIC_RESET_RETRIES; attempt += 1) {
    if (isFenced()) {
      return { status: 'fenced' }
    }
    const firstReq: UsageDashboardSyncRequest = {
      ...baseRequest,
      ...(useKnown ? { known: buildKnownSyncBaseline(existingV2) } : {})
    }
    const firstPage = await sendSync(firstReq)
    if (firstPage === null) {
      return null
    }
    if (isFenced()) {
      return { status: 'fenced' }
    }

    const expectedEpoch = firstPage.epoch
    const expectedRevision = firstPage.revision
    const initialState = firstPage.state
    const accumulatedReplace = new Map<string, UsageDashboardReportBlock>()
    const accumulatedRemove = new Set<string>()
    let current = firstPage
    let finalManifest = firstPage.manifest
    let latestJob = firstPage.job
    let restartNeeded = false

    const collectPage = (page: UsageDashboardSyncReply, pageIndex: number): boolean => {
      if (pageIndex > 0) {
        if (page.epoch !== expectedEpoch || page.revision !== expectedRevision) {
          return false
        }
        if (initialState !== 'reset' && page.state === 'reset') {
          return false
        }
      }
      for (const block of page.replace) {
        const key = blockKey(block.scope, block.provider)
        if (pageIndex > 0 && accumulatedReplace.has(key)) {
          return false
        }
        accumulatedReplace.set(key, block)
      }
      for (const key of page.remove) {
        accumulatedRemove.add(blockKey(key.scope, key.provider))
      }
      finalManifest = page.manifest
      if (page.job) {
        latestJob = page.job
      }
      return true
    }

    collectPage(firstPage, 0)

    let pageIndex = 0
    while (current.nextPage) {
      pageIndex += 1
      if (pageIndex >= MAX_SYNC_PAGES) {
        restartNeeded = true
        break
      }
      if (isFenced()) {
        return { status: 'fenced' }
      }
      const nextPage = await sendSync({
        scopes: baseRequest.scopes,
        providers: baseRequest.providers,
        priority: baseRequest.priority,
        action: 'read',
        pageToken: current.nextPage
      })
      if (nextPage === null) {
        return null
      }
      if (isFenced()) {
        return { status: 'fenced' }
      }
      if (!collectPage(nextPage, pageIndex)) {
        restartNeeded = true
        break
      }
      current = nextPage
    }

    if (restartNeeded) {
      useKnown = false
      continue
    }

    if (
      existingV2 &&
      existingV2.publication.epoch === expectedEpoch &&
      expectedRevision < existingV2.publication.revision &&
      initialState !== 'reset'
    ) {
      return { status: 'fenced' }
    }

    const canKeepExisting =
      existingV2 !== null &&
      existingV2.publication.epoch === expectedEpoch &&
      expectedEpoch !== 'building'
    const nextBlocks = new Map<string, UsageDashboardReportBlock>(
      canKeepExisting ? existingV2.blocks : []
    )
    for (const removed of accumulatedRemove) {
      nextBlocks.delete(removed)
    }
    for (const [key, block] of accumulatedReplace) {
      nextBlocks.set(key, block)
    }

    const manifestComplete = finalManifest.every((entry) => {
      if (entry.coverage === 'building' || entry.coverage === 'unavailable') {
        return true
      }
      const block = nextBlocks.get(blockKey(entry.scope, entry.provider))
      return block !== undefined && block.version === entry.version
    })
    if (!manifestComplete) {
      if (useKnown) {
        useKnown = false
        continue
      }
      throw new Error('Incomplete usage sync publication manifest')
    }

    const manifestMap = new Map<string, UsageDashboardManifestEntry>(
      canKeepExisting ? existingV2.manifest : []
    )
    for (const removed of accumulatedRemove) {
      manifestMap.delete(removed)
    }
    for (const entry of finalManifest) {
      manifestMap.set(blockKey(entry.scope, entry.provider), entry)
    }

    const verifiedAtMs = now()
    const observedAtMs = maxObservedAtMs(
      finalManifest,
      current.lastReconciledMs || current.indexedAtMs || current.asOfMs || verifiedAtMs
    )
    return {
      status: 'applied',
      state: current.state,
      publication: extractPublication(current),
      manifest: manifestMap,
      blocks: nextBlocks,
      replacedBlocks: [...accumulatedReplace.values()],
      removedKeys: [...accumulatedRemove],
      job: latestJob,
      verifiedAtMs,
      observedAtMs
    }
  }

  throw new Error('Usage sync restarted too many times during pagination')
}
