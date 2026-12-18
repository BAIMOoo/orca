import type { UsageDashboardReplica } from '../../../../../shared/usage-dashboard/replica-types'
import type {
  UsageDashboardBlockBucket,
  UsageDashboardReportBlock,
  UsageDashboardSyncReply
} from '../../../../../shared/usage-dashboard/sync-types'
import type { UsageDashboardRange } from '../usage-dashboard-contract'
import { alignToLocalHourMs, formatLocalDayKey } from '../usage-dashboard-buckets'
import type { AtomicV2SyncResult } from './sync-v2-fetcher'
import {
  blockKey,
  type UsageDashboardHostFreshness,
  type UsageDashboardSliceEntry,
  type UsageDashboardV2HostData
} from './types'

const ALL_RANGES: readonly UsageDashboardRange[] = ['24h', '7d', '30d', '90d']

export function bucketsHaveSameBoundaries(
  left: readonly UsageDashboardBlockBucket[],
  right: readonly UsageDashboardBlockBucket[]
): boolean {
  if (left.length !== right.length) {
    return false
  }
  for (let index = 0; index < left.length; index += 1) {
    if (
      left[index].bucketStartMs !== right[index].bucketStartMs ||
      left[index].bucketKey !== right[index].bucketKey
    ) {
      return false
    }
  }
  return true
}

export function blocksHaveSameBoundaries(
  left: UsageDashboardReportBlock,
  right: UsageDashboardReportBlock
): boolean {
  for (const range of ALL_RANGES) {
    const leftWin = left.windows[range]
    const rightWin = right.windows[range]
    if (leftWin.startMs !== rightWin.startMs || leftWin.endMs !== rightWin.endMs) {
      return false
    }
  }
  if (!bucketsHaveSameBoundaries(left.hours24, right.hours24)) {
    return false
  }
  if (!bucketsHaveSameBoundaries(left.days90, right.days90)) {
    return false
  }
  const leftDays7 = left.days7 ?? left.days90.slice(-7)
  const rightDays7 = right.days7 ?? right.days90.slice(-7)
  if (!bucketsHaveSameBoundaries(leftDays7, rightDays7)) {
    return false
  }
  const leftDays30 = left.days30 ?? left.days90.slice(-30)
  const rightDays30 = right.days30 ?? right.days90.slice(-30)
  return bucketsHaveSameBoundaries(leftDays30, rightDays30)
}

export function filterBoundaryCompatibleBlocks(
  blocks: readonly UsageDashboardReportBlock[],
  range: UsageDashboardRange
): {
  readonly compatible: UsageDashboardReportBlock[]
  readonly excludedCount: number
} {
  if (blocks.length <= 1) {
    return { compatible: [...blocks], excludedCount: 0 }
  }
  let reference = blocks[0]
  for (let index = 1; index < blocks.length; index += 1) {
    const candidate = blocks[index]
    const candEnd = candidate.windows[range].endMs
    const refEnd = reference.windows[range].endMs
    if (candEnd > refEnd) {
      reference = candidate
    }
  }
  const compatible: UsageDashboardReportBlock[] = []
  let excludedCount = 0
  for (const block of blocks) {
    if (blocksHaveSameBoundaries(block, reference)) {
      compatible.push(block)
    } else {
      excludedCount += 1
    }
  }
  return { compatible, excludedCount }
}

export function sliceBoundarySignature(slice: UsageDashboardSliceEntry): string {
  const parts: string[] = [`${slice.window.startMs}:${slice.window.endMs}`]
  for (const bucket of slice.buckets) {
    parts.push(`${bucket.bucketStartMs}:${bucket.bucketKey}`)
  }
  return parts.join('|')
}

export function hasCalendarWindowRolledOver(
  asOfMs: number,
  nowMs: number,
  range: UsageDashboardRange
): boolean {
  if (!Number.isFinite(asOfMs) || !Number.isFinite(nowMs) || nowMs <= asOfMs) {
    return false
  }
  if (range === '24h') {
    return alignToLocalHourMs(nowMs) > alignToLocalHourMs(asOfMs)
  }
  return formatLocalDayKey(new Date(nowMs)) !== formatLocalDayKey(new Date(asOfMs))
}

export function isV2BlockWindowRolledOver(
  block: UsageDashboardReportBlock,
  range: UsageDashboardRange,
  nowMs: number
): boolean {
  const win = block.windows[range]
  return Boolean(win && win.endMs <= nowMs)
}

export function isSliceWindowRolledOver(slice: UsageDashboardSliceEntry, nowMs: number): boolean {
  return (
    slice.window.endMs <= nowMs || hasCalendarWindowRolledOver(slice.asOfMs, nowMs, slice.range)
  )
}

type AppliedV2SyncResult = Extract<AtomicV2SyncResult, { status: 'applied' }>

export function shouldRejectStaleV2Install(
  currentV2: UsageDashboardV2HostData | null,
  result: AppliedV2SyncResult,
  myFetchSeq: number,
  lastAppliedV2FetchSeq: number
): boolean {
  if (!currentV2) {
    return false
  }
  if (currentV2.publication.epoch === result.publication.epoch) {
    return result.publication.revision < currentV2.publication.revision
  }
  if (currentV2.fromReplica) {
    return false
  }
  return (
    myFetchSeq < lastAppliedV2FetchSeq &&
    result.publication.asOfMs <= currentV2.publication.asOfMs &&
    result.publication.indexedAtMs <= currentV2.publication.indexedAtMs
  )
}

export function buildInstalledV2Data(
  currentV2: UsageDashboardV2HostData | null,
  result: AppliedV2SyncResult,
  myFetchSeq: number,
  lastAppliedV2FetchSeq: number,
  nowMs: number
): UsageDashboardV2HostData {
  const blockTouchedAtMs = new Map<string, number>()
  const sameLiveRev =
    currentV2 !== null &&
    !currentV2.fromReplica &&
    currentV2.publication.epoch === result.publication.epoch &&
    currentV2.publication.revision === result.publication.revision &&
    myFetchSeq < lastAppliedV2FetchSeq

  if (sameLiveRev) {
    const mergedBlocks = new Map(currentV2.blocks)
    const mergedManifest = new Map(currentV2.manifest)
    const refBlock = mergedBlocks.values().next().value
    for (const [key, block] of result.blocks) {
      if (!mergedBlocks.has(key) && (!refBlock || blocksHaveSameBoundaries(block, refBlock))) {
        mergedBlocks.set(key, block)
        const manifestEntry = result.manifest.get(key)
        if (manifestEntry) {
          mergedManifest.set(key, manifestEntry)
        }
      }
    }
    for (const key of mergedBlocks.keys()) {
      blockTouchedAtMs.set(key, currentV2.blockTouchedAtMs.get(key) ?? nowMs)
    }
    return {
      publication: currentV2.publication,
      manifest: mergedManifest,
      blocks: mergedBlocks,
      blockTouchedAtMs,
      state: currentV2.state,
      verifiedAtMs: Math.max(currentV2.verifiedAtMs, result.verifiedAtMs),
      observedAtMs: Math.min(currentV2.observedAtMs, result.observedAtMs),
      fromReplica: false
    }
  }

  for (const key of result.blocks.keys()) {
    blockTouchedAtMs.set(key, currentV2?.blockTouchedAtMs.get(key) ?? nowMs)
  }
  return {
    publication: result.publication,
    manifest: result.manifest,
    blocks: result.blocks,
    blockTouchedAtMs,
    state: result.state,
    verifiedAtMs: result.verifiedAtMs,
    observedAtMs: result.observedAtMs,
    fromReplica: false
  }
}

export function resolveSettledV2Freshness(
  settledState: UsageDashboardSyncReply['state'] | undefined,
  isComplete: boolean,
  fromReplica: boolean
): UsageDashboardHostFreshness {
  if (settledState === 'building') {
    return 'building'
  }
  if (settledState === 'partial' || !isComplete) {
    return 'partial'
  }
  return fromReplica ? 'stale' : 'fresh'
}

export function buildPersistableV2Replicas(
  installedV2: UsageDashboardV2HostData,
  allowAllScope: boolean
): UsageDashboardReplica[] {
  return [...installedV2.blocks.values()]
    .filter((block) => block.scope === 'orca' || allowAllScope)
    .map((block) => {
      const m = installedV2.manifest.get(blockKey(block.scope, block.provider))
      return {
        kind: 'v2',
        block,
        publication: installedV2.publication,
        status: m?.status ?? 'ready',
        observedAtMs: m?.observedAtMs ?? installedV2.observedAtMs,
        verifiedAtMs: installedV2.verifiedAtMs
      }
    })
}
