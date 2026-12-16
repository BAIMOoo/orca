import { lstat, mkdir, mkdtemp, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { writeFileDurable } from '../../filesystem/durable-file-write'
import {
  nativeRealpath,
  readVerifiedFrontendFile,
  validateFrontendSource,
  type VerifiedFrontendFile
} from './frontend-source'
import type { CustomFrontendPreferenceRecord } from './types'

const PREFERENCES_FILE = 'custom-frontend.json'
const MAX_PREFERENCE_BYTES = 64 * 1024

type PreferencesFile = { version: 1; profiles: Record<string, CustomFrontendPreferenceRecord> }

export type CustomFrontendPreferences = {
  read(profileId: string): Promise<CustomFrontendPreferenceRecord | null>
  save(profileId: string, approval: CustomFrontendPreferenceRecord): Promise<void>
  clear(profileId: string): Promise<void>
}

export async function readSavedFrontend(preferences: CustomFrontendPreferences, profileId: string) {
  const record = await preferences.read(profileId).catch(() => undefined)
  const directory = record?.approvedRealRoot ?? null
  const source = directory === null ? null : await validateFrontendSource(directory, directory)
  if (source?.ok) {
    return source
  }
  return {
    mode: directory === null ? 'bundled' : 'unavailable',
    directory,
    lastErrorCode: source?.errorCode ?? (record === undefined ? 'persistence_failed' : null)
  } as const
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isApproval(value: unknown): value is CustomFrontendPreferenceRecord {
  return (
    isRecord(value) &&
    value.version === 1 &&
    typeof value.approvedRealRoot === 'string' &&
    value.approvedRealRoot.length > 0 &&
    typeof value.approvedAt === 'number' &&
    Number.isSafeInteger(value.approvedAt) &&
    value.approvedAt >= 0
  )
}

async function getPreferenceFile(path: string): Promise<VerifiedFrontendFile | null> {
  const stats = await lstat(path, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return null
    }
    throw error
  })
  if (!stats) {
    return null
  }
  if (!stats.isFile() || stats.nlink !== 1n || (await nativeRealpath(path)) !== path) {
    throw new Error('Frontend preferences are not a canonical regular file')
  }
  return { path, stats }
}

export function createCustomFrontendPreferences(
  canonicalUserData: string
): CustomFrontendPreferences {
  let pinnedRealUserData: string | null = null
  let pending = Promise.resolve()

  async function resolveUserData(create: boolean): Promise<string | null> {
    const realUserData = await nativeRealpath(canonicalUserData).catch(
      async (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT' || pinnedRealUserData !== null) {
          throw error
        }
        if (!create) {
          return null
        }
        await mkdir(canonicalUserData, { recursive: true })
        return nativeRealpath(canonicalUserData)
      }
    )
    if (pinnedRealUserData !== null && realUserData !== pinnedRealUserData) {
      throw new Error('Frontend preferences directory changed')
    }
    pinnedRealUserData = realUserData
    return realUserData
  }

  async function read(realUserData: string): Promise<Map<string, CustomFrontendPreferenceRecord>> {
    const path = join(realUserData, PREFERENCES_FILE)
    const file = await getPreferenceFile(path)
    if (!file) {
      return new Map()
    }
    const { bytes } = await readVerifiedFrontendFile(file, MAX_PREFERENCE_BYTES, false, () =>
      getPreferenceFile(path)
    )
    const raw: unknown = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(bytes ?? undefined)
    )
    if (!isRecord(raw) || raw.version !== 1 || !isRecord(raw.profiles)) {
      throw new Error('Unsupported frontend preferences')
    }
    const result = new Map<string, CustomFrontendPreferenceRecord>()
    for (const [profileId, approval] of Object.entries(raw.profiles)) {
      if (profileId.length === 0 || !isApproval(approval)) {
        throw new Error('Invalid frontend profile approval')
      }
      result.set(profileId, approval)
    }
    return result
  }

  async function write(
    realUserData: string,
    profiles: Map<string, CustomFrontendPreferenceRecord>
  ): Promise<void> {
    const file: PreferencesFile = { version: 1, profiles: Object.fromEntries(profiles) }
    const payload = `${JSON.stringify(file, null, 2)}\n`
    if (Buffer.byteLength(payload) > MAX_PREFERENCE_BYTES) {
      throw new Error('Frontend preferences exceed the byte limit')
    }
    // A private staging directory keeps durable-file-write's plain open away from preexisting links.
    const staging = await mkdtemp(join(realUserData, '.custom-frontend-'))
    try {
      await writeFileDurable(
        join(staging, PREFERENCES_FILE),
        join(realUserData, PREFERENCES_FILE),
        payload,
        0o600
      )
    } finally {
      await rmdir(staging).catch(() => {})
    }
  }

  function mutate(
    profileId: string,
    approval: CustomFrontendPreferenceRecord | null
  ): Promise<void> {
    const result = pending.then(async () => {
      if (profileId.length === 0 || (approval && !isApproval(approval))) {
        throw new Error('Invalid frontend profile approval')
      }
      const realUserData = await resolveUserData(approval !== null)
      if (realUserData === null) {
        return
      }
      const profiles = await read(realUserData)
      if (approval) {
        profiles.set(profileId, approval)
      } else if (!profiles.delete(profileId)) {
        return
      }
      await write(realUserData, profiles)
    })
    pending = result.catch(() => {})
    return result
  }

  return {
    async read(profileId) {
      await pending
      const realUserData = await resolveUserData(false)
      return realUserData === null ? null : ((await read(realUserData)).get(profileId) ?? null)
    },
    save: (profileId, approval) => mutate(profileId, { ...approval }),
    clear: (profileId) => mutate(profileId, null)
  }
}
