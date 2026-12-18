import type {
  UsageDashboardManifestEntry,
  UsageDashboardPublication,
  UsageDashboardReportBlock,
  UsageDashboardSyncReply,
  UsageDashboardSyncRequest
} from '../../../../../shared/usage-dashboard/sync-types'
import { blocksHaveSameBoundaries } from './block-boundaries'
import { blockKey, type UsageDashboardV2HostData } from './types'

const MAX_SYNC_PAGES = 16
const MAX_ATOMIC_RESET_RETRIES = 2

export type AtomicV2SyncResult =
  | {
      readonly status: 'fenced'
      readonly staleRevision?: true
      readonly job?: UsageDashboardSyncReply['job']
    }
  | {
      readonly status: 'applied'
      readonly state: UsageDashboardSyncReply['state']
      readonly publication: Omit<UsageDashboardPublication, 'manifest'>
      readonly manifest: Map<string, UsageDashboardManifestEntry>
      readonly blocks: Map<string, UsageDashboardReportBlock>
      readonly replacedBlocks: UsageDashboardReportBlock[]
      readonly removedKeys: string[]
      readonly droppedIncompatibleOldBlocks: boolean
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

function oldestObservedAtMs(
  manifest: ReadonlyMap<string, UsageDashboardManifestEntry>,
  fallbackMs: number
): number {
  let oldest = Number.POSITIVE_INFINITY
  for (const entry of manifest.values()) {
    if (entry.observedAtMs > 0 && entry.observedAtMs < oldest) {
      oldest = entry.observedAtMs
    }
  }
  return Number.isFinite(oldest) ? oldest : fallbackMs
}

function isOldBlockWindowExpiredForPublication(
  oldBlock: UsageDashboardReportBlock,
  publicationAsOfMs: number
): boolean {
  return (
    oldBlock.windows['24h'].endMs <= publicationAsOfMs ||
    oldBlock.windows['90d'].endMs <= publicationAsOfMs
  )
}

/**
 * Fetches all `nextPage` pages for one `(epoch, revision)` publication before validating manifest
 * completeness and boundary consistency. Never installs partial pages or mixes incompatible windows.
 */
export async function fetchAtomicV2Sync(input: {
  readonly sendSync: (req: UsageDashboardSyncRequest) => Promise<UsageDashboardSyncReply | null>
  readonly baseRequest: Omit<UsageDashboardSyncRequest, 'known' | 'pageToken'>
  readonly existingV2?: UsageDashboardV2HostData | null
  readonly getExistingV2?: () => UsageDashboardV2HostData | null
  readonly isFenced: () => boolean
  readonly now: () => number
}): Promise<AtomicV2SyncResult | null> {
  const { sendSync, baseRequest, isFenced, now } = input
  const readExistingV2 = input.getExistingV2 ?? (() => input.existingV2 ?? null)
  let useKnown = readExistingV2() !== null

  for (let attempt = 0; attempt <= MAX_ATOMIC_RESET_RETRIES; attempt += 1) {
    if (isFenced()) {
      return { status: 'fenced' }
    }
    const baselineV2 = readExistingV2()
    const firstReq: UsageDashboardSyncRequest = {
      ...baseRequest,
      ...(useKnown && baselineV2 ? { known: buildKnownSyncBaseline(baselineV2) } : {})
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
    const initialLive = readExistingV2()
    if (
      initialLive &&
      initialLive.publication.epoch === expectedEpoch &&
      expectedRevision < initialLive.publication.revision
    ) {
      return {
        status: 'fenced',
        staleRevision: true,
        ...(firstPage.job ? { job: firstPage.job } : {})
      }
    }
    const accumulatedReplace = new Map<string, UsageDashboardReportBlock>()
    const accumulatedRemove = new Set<string>()
    let current = firstPage
    let finalManifest = firstPage.manifest
    let latestJob = firstPage.job
    let restartNeeded = false
    let pageRefBlock: UsageDashboardReportBlock | null = null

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
        if (!pageRefBlock) {
          pageRefBlock = block
        } else if (!blocksHaveSameBoundaries(block, pageRefBlock)) {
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

    if (!collectPage(firstPage, 0)) {
      useKnown = false
      continue
    }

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

    const liveExisting = readExistingV2()
    if (
      liveExisting &&
      liveExisting.publication.epoch === expectedEpoch &&
      expectedRevision < liveExisting.publication.revision
    ) {
      return {
        status: 'fenced',
        staleRevision: true,
        ...(latestJob ? { job: latestJob } : {})
      }
    }

    const finalManifestMap = new Map<string, UsageDashboardManifestEntry>()
    for (const entry of finalManifest) {
      finalManifestMap.set(blockKey(entry.scope, entry.provider), entry)
    }

    const canKeepExisting =
      liveExisting !== null &&
      liveExisting.publication.epoch === expectedEpoch &&
      expectedEpoch !== 'building'
    const sameRevision = canKeepExisting && liveExisting.publication.revision === expectedRevision

    const nextBlocks = new Map<string, UsageDashboardReportBlock>()
    const manifestMap = new Map<string, UsageDashboardManifestEntry>()
    let droppedIncompatibleOldBlocks = false

    if (canKeepExisting) {
      for (const [key, oldBlock] of liveExisting.blocks.entries()) {
        if (accumulatedRemove.has(key) || accumulatedReplace.has(key)) {
          continue
        }
        if (pageRefBlock && !blocksHaveSameBoundaries(oldBlock, pageRefBlock)) {
          droppedIncompatibleOldBlocks = true
          continue
        }
        if (isOldBlockWindowExpiredForPublication(oldBlock, current.asOfMs)) {
          droppedIncompatibleOldBlocks = true
          continue
        }
        const manifestEntry = finalManifestMap.get(key)
        if (!sameRevision) {
          if (!manifestEntry || manifestEntry.version !== oldBlock.version) {
            droppedIncompatibleOldBlocks = true
            continue
          }
        } else if (manifestEntry && manifestEntry.version !== oldBlock.version) {
          droppedIncompatibleOldBlocks = true
          continue
        }
        nextBlocks.set(key, oldBlock)
        const carriedManifest = manifestEntry ?? liveExisting.manifest.get(key)
        if (carriedManifest) {
          manifestMap.set(key, carriedManifest)
        }
      }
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

    for (const removed of accumulatedRemove) {
      manifestMap.delete(removed)
    }
    for (const [key, entry] of finalManifestMap) {
      if (!accumulatedRemove.has(key)) {
        manifestMap.set(key, entry)
      }
    }

    const verifiedAtMs = now()
    const observedAtMs = oldestObservedAtMs(
      manifestMap,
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
      droppedIncompatibleOldBlocks,
      job: latestJob,
      verifiedAtMs,
      observedAtMs
    }
  }

  throw new Error('Usage sync restarted too many times during pagination')
}
