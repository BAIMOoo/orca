import { afterAll, beforeAll, expect, it } from 'vitest'
import { build } from 'esbuild'
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import SyncDatabase from '../../sqlite/sync-database'
import type {
  UsageDashboardReplica,
  UsageDashboardReplicaHostBinding,
  UsageDashboardReplicaResult
} from '../../../shared/usage-dashboard/replica-types'
import { event, ledgerFixture, source, targets, writeEvents } from '../project/ledger-fixture'
import { publishUsageDashboard } from '../project/block-publisher'
import { DashboardReplicaClient } from './dashboard-replica-client'
import { replicaDatabasePath } from './replica-db'

let bundleDir: string
let workerPath: string
beforeAll(async () => {
  bundleDir = mkdtempSync(join(tmpdir(), 'orca-replica-bundle-'))
  workerPath = join(bundleDir, 'usage-scan-worker-entry.cjs')
  await build({
    entryPoints: [resolve('src/main/usage/scan-worker/usage-scan-worker-entry.ts')],
    outfile: workerPath,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    logLevel: 'silent'
  })
})
afterAll(() => rmSync(bundleDir, { recursive: true, force: true }))

function binding(hostIdentity: string): UsageDashboardReplicaHostBinding {
  return {
    profileId: 'profile',
    tenantKey: 'tenant',
    hostIdentity,
    pairingEpoch: 'one',
    authEpoch: 'one'
  }
}

function value<T>(result: UsageDashboardReplicaResult<T>): T {
  if (!result.ok) {
    throw new Error(result.reason)
  }
  return result.value
}

function replicas() {
  const fixture = ledgerFixture()
  try {
    const nowMs = Date.parse('2026-12-18T10:43:00Z')
    writeEvents(fixture.ledger, source('codex', 'fixture'), [
      event('codex', 'event', nowMs, 'gpt-5')
    ])
    const snapshot = publishUsageDashboard(fixture.db, {
      nowMs,
      indexedAtMs: nowMs,
      lastReconciledMs: nowMs,
      targets: targets().filter((target) => target.provider === 'codex')
    })
    const { manifest: _manifest, ...publication } = snapshot.publication
    const times = { observedAtMs: nowMs, verifiedAtMs: nowMs }
    const block = snapshot.blocks.find((block) => block.scope === 'orca')!
    const v2: UsageDashboardReplica = { kind: 'v2', block, publication, status: 'ready', ...times }
    const all: UsageDashboardReplica = {
      ...v2,
      block: snapshot.blocks.find((block) => block.scope === 'all')!
    }
    const legacy: UsageDashboardReplica = {
      kind: 'legacy',
      scope: 'orca',
      provider: 'codex',
      range: '24h',
      window: block.windows['24h'],
      buckets: block.hours24,
      coverage: 'complete',
      asOfMs: nowMs,
      ...times
    }
    return { v2, all, legacy }
  } finally {
    fixture.close()
  }
}

it('enforces-namespace-isolation-lru-eviction-and-clear', async () => {
  const baseDir = mkdtempSync(join(tmpdir(), 'orca-replica-test-'))
  const budget = 128 * 1024
  let client = new DashboardReplicaClient(baseDir, workerPath, budget)
  const { v2, legacy, all } = replicas()
  const read = async (binding: UsageDashboardReplicaHostBinding) =>
    value(await client.request({ operation: 'readReplicas', request: { binding } }))
  const write = async (binding: UsageDashboardReplicaHostBinding, replica: UsageDashboardReplica) =>
    value(await client.request({ operation: 'writeReplica', request: { binding, replica } }))
  const admit = async (binding: UsageDashboardReplicaHostBinding, admitted: boolean) =>
    value(
      await client.request({
        operation: 'setAllScopeAdmitted',
        request: { target: 'replica', binding, admitted }
      })
    )
  const alpha = binding('alpha')
  const beta = binding('beta')
  const gamma = binding('gamma')
  try {
    await write(alpha, v2)
    await write(beta, legacy)
    await write(gamma, v2)
    await client.dispose()
    client = new DashboardReplicaClient(baseDir, workerPath, budget)
    expect(await read(beta)).toEqual([legacy])
    expect(await read(gamma)).toEqual([v2])
    expect(await read(alpha)).toEqual([v2])
    expect(v2.block.windows['24h'].providerSummary.totalProcessedTokens).toBe(10)
    let evicted = 0
    for (let index = 0; index < 20 && !evicted; index++) {
      evicted = (await write(binding(`new-${index}`), v2)).evictedBlocks
    }
    expect(evicted).toBeGreaterThan(0)
    expect(await read(beta)).toEqual([])
    expect(await read(alpha)).toEqual([v2])
    const path = replicaDatabasePath(baseDir)
    expect(
      ['', '-wal', '-shm'].reduce(
        (bytes, suffix) => bytes + (statSync(path + suffix, { throwIfNoEntry: false })?.size ?? 0),
        0
      )
    ).toBeLessThanOrEqual(budget)

    const changed = { ...alpha, pairingEpoch: 'two' }
    expect(await read(changed)).toEqual([])
    expect(
      await client.request({ operation: 'writeReplica', request: { binding: alpha, replica: v2 } })
    ).toEqual({ ok: false, reason: 'binding-changed' })
    await write(changed, v2)
    const newAuth = { ...changed, authEpoch: 'two' }
    expect(await read(newAuth)).toEqual([])
    await write(newAuth, v2)
    const authorized = { ...newAuth, tenantKey: 'new-tenant' }
    expect(await read(authorized)).toEqual([])
    await write(authorized, v2)
    await admit(authorized, true)
    await write(authorized, all)
    await admit(authorized, false)
    expect(await read(authorized)).toEqual([v2])
    expect(
      await client.request({
        operation: 'writeReplica',
        request: { binding: authorized, replica: all }
      })
    ).toEqual({ ok: false, reason: 'scope-revoked' })
    const otherProfile = { ...beta, profileId: 'other' }
    await write(otherProfile, legacy)
    expect(
      value(
        await client.request({
          operation: 'evictHost',
          request: { profileId: authorized.profileId, hostIdentity: authorized.hostIdentity }
        })
      )
    ).toEqual({ clearedBlocks: 1, clearedHosts: 1 })
    expect(await read(authorized)).toEqual([])
    expect(await read(otherProfile)).toEqual([legacy])
    expect(
      value(await client.request({ operation: 'clearAll', request: { profileId: 'profile' } }))
        .clearedBlocks
    ).toBeGreaterThan(0)
    await client.dispose()
    client = new DashboardReplicaClient(baseDir, workerPath, budget)
    expect(await read(gamma)).toEqual([])
    expect(await read(authorized)).toEqual([])
    expect(await read(otherProfile)).toEqual([legacy])
  } finally {
    await client.dispose()
    rmSync(baseDir, { recursive: true, force: true })
  }
})

it('preserves newer, locked, and read-only database bytes', async () => {
  const baseDir = mkdtempSync(join(tmpdir(), 'orca-replica-storage-errors-'))
  const path = replicaDatabasePath(baseDir)
  const read = async () => {
    const client = new DashboardReplicaClient(baseDir, workerPath)
    try {
      return await client.request({
        operation: 'readReplicas',
        request: { binding: binding('alpha') }
      })
    } finally {
      await client.dispose()
    }
  }
  try {
    expect(await read()).toEqual({ ok: true, value: [] })
    const beforeLock = readFileSync(path)
    const lock = new SyncDatabase(path)
    try {
      lock.exec('BEGIN IMMEDIATE')
      expect(await read()).toEqual({ ok: false, reason: 'busy' })
      expect(readFileSync(path)).toEqual(beforeLock)
    } finally {
      lock.exec('ROLLBACK')
      lock.close()
    }
    if (process.platform === 'win32' || process.getuid?.() !== 0) {
      const original = readFileSync(path)
      chmodSync(path, 0o400)
      try {
        expect(await read()).toEqual({ ok: false, reason: 'permission' })
        expect(readFileSync(path)).toEqual(original)
      } finally {
        chmodSync(path, 0o600)
      }
    }
    const newer = new SyncDatabase(path)
    newer.exec('PRAGMA user_version = 999')
    newer.close()
    const original = readFileSync(path)
    expect(await read()).toEqual({ ok: false, reason: 'newer-schema' })
    expect(readFileSync(path)).toEqual(original)
  } finally {
    rmSync(baseDir, { recursive: true, force: true })
  }
})
