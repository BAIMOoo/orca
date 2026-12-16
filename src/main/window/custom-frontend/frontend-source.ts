import { constants, realpath, type BigIntStats } from 'node:fs'
import { lstat, open, stat, statfs, type FileHandle } from 'node:fs/promises'
import { isAbsolute, join, parse, relative, sep } from 'node:path'

type SourceError =
  | 'invalid_directory'
  | 'missing_index_html'
  | 'untrusted_location'
  | 'realpath_changed'
type RootCheck =
  | { ok: true; approvedRealRoot: string; stats: BigIntStats }
  | { ok: false; errorCode: SourceError }

export type CustomFrontendSource =
  | { ok: true; approvedRealRoot: string; indexVersion: string }
  | { ok: false; errorCode: SourceError }

export const MAX_FRONTEND_ASSET_BYTES = 64 * 1024 * 1024

const LINUX_LOCAL_FILESYSTEMS = new Set([
  0x2fc12fc1, // ZFS
  0x4244, // HFS
  0x482b, // HFS+
  0x4d44, // FAT
  0x5346544e, // NTFS
  0x58465342, // XFS
  0x794c7630, // overlay
  0x9123683e, // Btrfs
  0xe0f5e1e2, // EROFS
  0xef53, // ext2/3/4
  0xf2f52010, // F2FS
  0x01021994, // tmpfs
  0x2011bab0 // exFAT
])

const WINDOWS_DEVICE = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$|clock\$)$/i
const OPEN_READ_FLAGS =
  constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0)

export function isSafeFrontendSegment(segment: string): boolean {
  return (
    segment.length > 0 &&
    !/[\\/:<>"|?*]|\p{Cc}/u.test(segment) &&
    !/[. ]$|\.asar$/i.test(segment) &&
    !WINDOWS_DEVICE.test(segment.split('.', 1)[0].trimEnd())
  )
}

function hasLocalPathSyntax(path: string): boolean {
  if (process.platform === 'win32' ? !/^[a-z]:[\\/]/i.test(path) : !/^\/(?!\/)/.test(path)) {
    return false
  }
  const tail = path.slice(parse(path).root.length)
  const segments = tail.split(process.platform === 'win32' ? /[\\/]/ : '/')
  return segments.filter(Boolean).every(isSafeFrontendSegment)
}

export function nativeRealpath(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    realpath.native(path, (error, canonical) => (error ? reject(error) : resolve(canonical)))
  })
}

async function isVerifiedLocalVolume(path: string, device: bigint): Promise<boolean> {
  if (process.platform === 'win32') {
    // inspectFrontendRoot has already checked both the drive and the final path via native realpath.
    return true
  }
  if (process.platform === 'linux') {
    return LINUX_LOCAL_FILESYSTEMS.has((await statfs(path)).type >>> 0)
  }
  if (process.platform === 'darwin') {
    // Node cannot identify remote macOS mounts. Admit only the startup System and Data volumes.
    const volumes = await Promise.all(
      ['/', '/System/Volumes/Data'].map((volume) =>
        stat(volume, { bigint: true }).catch(() => null)
      )
    )
    return volumes.some((volume) => volume?.dev === device)
  }
  return false
}

export async function inspectFrontendRoot(
  directory: string,
  expectedRoot?: string
): Promise<RootCheck> {
  if (!directory) {
    return { ok: false, errorCode: 'invalid_directory' }
  }
  if (!hasLocalPathSyntax(directory)) {
    return { ok: false, errorCode: 'untrusted_location' }
  }
  try {
    if (
      process.platform === 'win32' &&
      !hasLocalPathSyntax(await nativeRealpath(parse(directory).root))
    ) {
      return { ok: false, errorCode: 'untrusted_location' }
    }
    const approvedRealRoot = await nativeRealpath(directory)
    if (expectedRoot !== undefined && expectedRoot !== approvedRealRoot) {
      return { ok: false, errorCode: 'realpath_changed' }
    }
    if (!hasLocalPathSyntax(approvedRealRoot)) {
      return { ok: false, errorCode: 'untrusted_location' }
    }
    const stats = await lstat(approvedRealRoot, { bigint: true })
    if (!stats.isDirectory()) {
      return { ok: false, errorCode: 'invalid_directory' }
    }
    if (!(await isVerifiedLocalVolume(approvedRealRoot, stats.dev))) {
      return { ok: false, errorCode: 'untrusted_location' }
    }
    return { ok: true, approvedRealRoot, stats }
  } catch {
    return { ok: false, errorCode: 'invalid_directory' }
  }
}

export function isPathInsideRoot(root: string, candidate: string): boolean {
  if (!isAbsolute(root) || !isAbsolute(candidate)) {
    return false
  }
  const tail = relative(root, candidate)
  // win32 relative folds case even inside a case-sensitive NTFS directory.
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`
  return (
    candidate.startsWith(prefix) &&
    tail !== '' &&
    tail !== '..' &&
    !tail.startsWith(`..${sep}`) &&
    !isAbsolute(tail)
  )
}

export type VerifiedFrontendFile = { path: string; stats: BigIntStats }

export async function resolveFrontendFile(
  root: Extract<RootCheck, { ok: true }>,
  segments: readonly string[]
): Promise<VerifiedFrontendFile | null> {
  if (!segments.every(isSafeFrontendSegment)) {
    return null
  }
  try {
    const { approvedRealRoot } = root
    const candidate = join(approvedRealRoot, ...segments)
    if (!isPathInsideRoot(approvedRealRoot, candidate)) {
      return null
    }
    const path = await nativeRealpath(candidate)
    if (!hasLocalPathSyntax(path) || !isPathInsideRoot(approvedRealRoot, path)) {
      return null
    }
    const stats = await lstat(path, { bigint: true })
    return stats.isFile() && stats.dev === root.stats.dev && stats.nlink === 1n
      ? { path, stats }
      : null
  } catch {
    return null
  }
}

export function isSameFile(left: BigIntStats, right: BigIntStats): boolean {
  return left.dev === right.dev && left.ino === right.ino
}

function isSameFileVersion(left: BigIntStats, right: BigIntStats): boolean {
  return (
    isSameFile(left, right) &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs
  )
}

async function readBounded(handle: FileHandle, size: number): Promise<Uint8Array<ArrayBuffer>> {
  const bytes = new Uint8Array(size + 1)
  let offset = 0
  while (offset <= size) {
    const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
    if (bytesRead === 0) {
      break
    }
    offset += bytesRead
  }
  if (offset !== size) {
    throw new Error('Frontend file size changed while reading')
  }
  return bytes.subarray(0, offset)
}

export async function readVerifiedFrontendFile(
  file: VerifiedFrontendFile,
  limit: number,
  head: boolean,
  verify: () => Promise<VerifiedFrontendFile | null>
): Promise<{ bytes: Uint8Array<ArrayBuffer> | null; size: number }> {
  if (file.stats.size > limit) {
    throw new Error('Frontend file exceeds the byte limit')
  }
  const handle = await open(file.path, OPEN_READ_FLAGS)
  try {
    const stats = await handle.stat({ bigint: true })
    const current = await verify()
    // Recheck the opened identity after resolving the path again, including ancestor links.
    if (
      !stats.isFile() ||
      !current ||
      !isSameFileVersion(file.stats, stats) ||
      !isSameFileVersion(current.stats, stats) ||
      current.path !== file.path
    ) {
      throw new Error('Frontend file changed before reading')
    }
    const size = Number(stats.size)
    const bytes = head ? null : await readBounded(handle, size)
    const afterRead = await handle.stat({ bigint: true })
    const final = head ? current : await verify()
    if (
      !final ||
      final.path !== file.path ||
      !isSameFileVersion(stats, final.stats) ||
      !isSameFileVersion(stats, afterRead)
    ) {
      throw new Error('Frontend file changed while reading')
    }
    return { bytes, size }
  } finally {
    await handle.close()
  }
}

export async function readIndexVersion(
  approvedRealRoot: string,
  rootCheck?: Extract<RootCheck, { ok: true }>
): Promise<string | null> {
  const root = rootCheck ?? (await inspectFrontendRoot(approvedRealRoot, approvedRealRoot))
  if (!root.ok) {
    return null
  }
  const index = await resolveFrontendFile(root, ['index.html'])
  return index && index.stats.size <= MAX_FRONTEND_ASSET_BYTES
    ? `${Number(index.stats.mtimeNs) / 1_000_000}:${index.stats.size}`
    : null
}

export async function validateFrontendSource(
  directory: string,
  expectedRoot?: string
): Promise<CustomFrontendSource> {
  const root = await inspectFrontendRoot(directory, expectedRoot)
  if (!root.ok) {
    return root
  }
  const indexVersion = await readIndexVersion(root.approvedRealRoot, root)
  if (indexVersion === null) {
    return { ok: false, errorCode: 'missing_index_html' }
  }
  return { ok: true, approvedRealRoot: root.approvedRealRoot, indexVersion }
}
