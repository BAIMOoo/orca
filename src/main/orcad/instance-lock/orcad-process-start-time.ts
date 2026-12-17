// Linux ticks/boot ID avoid drifting wall time; Windows uses kernel creation time. Unknown never proves exit.
import { readFileSync, statSync } from 'node:fs'
import { parseLinuxStartTicks } from '../../agent-hooks/installation/locking/managed-hook-owner-identity'
import {
  getProcessStartedAtMs,
  START_TIME_TOLERANCE_MS,
  startTimesWithinTolerance
} from '../../daemon/endpoint/identity/daemon-process-start-time'
import {
  probeWindowsProcessSnapshot,
  readWindowsProcessCreationTime,
  type WindowsProcessSnapshotProbe
} from '../../windows/windows-process-table'

export type OrcadProcessIncarnation = { linuxStartTicks: string; bootId: string }

/** Older writers omit incarnation fields. */
export type OrcadRecordedIdentity = {
  startedAtMs: number | null
  linuxStartTicks?: string
  bootId?: string
  /** Holder POSIX uid (decimal) or Windows username. */
  identity?: string
}

/** Only differs or absent proves the recorded holder is gone; unproven means wall-clock drift may explain the mismatch. */
export type OrcadProcessIdentityVerdict = 'matches' | 'differs' | 'absent' | 'unknown' | 'unproven'

export type OrcadProcessIdentityReaders = {
  startedAtMs?: (pid: number) => number | null
  incarnation?: (pid: number) => OrcadProcessIncarnation | null
  ownerUid?: (pid: number) => number | null
  platform?: NodeJS.Platform
  /** Set when process.kill(pid, 0) threw EPERM, so Windows queries one atomic system snapshot. */
  permissionDenied?: boolean
  windowsSnapshotProbe?: (pid: number) => WindowsProcessSnapshotProbe
}

export function readOrcadProcessStartedAtMs(pid: number): number | null {
  return process.platform === 'win32'
    ? readWindowsProcessCreationTime(pid)
    : getProcessStartedAtMs(pid)
}

/** Linux start ticks and boot ID are independent of wall-clock adjustments. */
export function readOrcadProcessIncarnation(pid: number): OrcadProcessIncarnation | null {
  if (process.platform !== 'linux') {
    return null
  }
  try {
    const linuxStartTicks = parseLinuxStartTicks(readFileSync(`/proc/${pid}/stat`, 'utf8'))
    const bootId = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim()
    return linuxStartTicks && /^\d+$/.test(linuxStartTicks) && bootId
      ? { linuxStartTicks, bootId }
      : null
  } catch {
    return null
  }
}

/** Non-dumpable Linux processes may appear owned by root. */
export function readOrcadProcessOwnerUid(pid: number): number | null {
  try {
    return statSync(`/proc/${pid}`).uid
  } catch {
    return null
  }
}

export function readOrcadProcessName(pid: number): string | null {
  try {
    const name = readFileSync(`/proc/${pid}/comm`, 'utf8')
      .trim()
      .replace(/[^\x20-\x7e]/g, '?')
    return name || null
  } catch {
    return null
  }
}

/** Different uid proves reuse except root/overflow, which may mask non-dumpable or unmapped owners. */
function ownerProvesAnotherProcess(
  pid: number,
  recorded: OrcadRecordedIdentity,
  readers: OrcadProcessIdentityReaders
): boolean {
  if (!recorded.identity || !/^\d+$/.test(recorded.identity)) {
    return false
  }
  const owner = (readers.ownerUid ?? readOrcadProcessOwnerUid)(pid)
  if (owner === null || owner === 0 || owner === Number(recorded.identity)) {
    return false
  }
  let overflowUid = 65534
  try {
    const parsed = Number(readFileSync('/proc/sys/kernel/overflowuid', 'utf8').trim())
    if (Number.isSafeInteger(parsed)) {
      overflowUid = parsed
    }
  } catch {
    // Fall back to the Linux default overflowuid.
  }
  return owner !== overflowUid
}

export function recordedOrcadProcessIncarnation(
  recorded: OrcadRecordedIdentity
): OrcadProcessIncarnation | null {
  return recorded.linuxStartTicks && recorded.bootId
    ? { linuxStartTicks: recorded.linuxStartTicks, bootId: recorded.bootId }
    : null
}

export function compareOrcadProcessIdentity(
  pid: number,
  recorded: OrcadRecordedIdentity,
  readers: OrcadProcessIdentityReaders = {}
): OrcadProcessIdentityVerdict {
  const expected = recordedOrcadProcessIncarnation(recorded)
  if (expected) {
    const actual = (readers.incarnation ?? readOrcadProcessIncarnation)(pid)
    if (!actual) {
      return 'unknown'
    }
    return actual.bootId === expected.bootId && actual.linuxStartTicks === expected.linuxStartTicks
      ? 'matches'
      : 'differs'
  }
  const platform = readers.platform ?? process.platform
  if (platform === 'win32' && readers.permissionDenied) {
    const probe = (readers.windowsSnapshotProbe ?? probeWindowsProcessSnapshot)(pid)
    if (probe.kind === 'absent') {
      return 'absent'
    }
    if (
      probe.kind !== 'present' ||
      probe.creationTimeMs === null ||
      recorded.startedAtMs === null
    ) {
      return 'unknown'
    }
    return startTimesWithinTolerance(
      probe.creationTimeMs,
      recorded.startedAtMs,
      START_TIME_TOLERANCE_MS
    )
      ? 'matches'
      : 'differs'
  }
  const actual = (readers.startedAtMs ?? readOrcadProcessStartedAtMs)(pid)
  if (actual === null || recorded.startedAtMs === null) {
    return 'unknown'
  }
  if (startTimesWithinTolerance(actual, recorded.startedAtMs, START_TIME_TOLERANCE_MS)) {
    return 'matches'
  }
  // Only Linux recomputes creation time from a drifting btime.
  if (platform !== 'linux') {
    return 'differs'
  }
  return ownerProvesAnotherProcess(pid, recorded, readers) ? 'differs' : 'unproven'
}
