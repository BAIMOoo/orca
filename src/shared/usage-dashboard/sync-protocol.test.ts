import { expect, it } from 'vitest'
import { UsageDashboardQueryParams } from './protocol'
import { usageDashboardSyncRequestSchema, usageDashboardSyncReplySchema } from './sync-protocol'

it('strict sync v2 request limits preserve the v1 contract', () => {
  const request = { scopes: ['orca'], providers: ['codex'], action: 'read' }
  expect(usageDashboardSyncRequestSchema.safeParse(request).success).toBe(true)
  expect(usageDashboardSyncRequestSchema.safeParse({ ...request, scopes: ['all'] }).success).toBe(
    true
  )
  const block = { scope: 'orca', provider: 'codex', version: 'abc' }
  for (const invalid of [
    { scopes: ['orca', 'all', 'orca'] },
    { scopes: ['orca', 'orca'] },
    { scopes: ['external'] },
    { providers: ['codex', 'codex'] },
    { providers: [] },
    { action: 'delete' },
    { targetCutMs: Number.MAX_SAFE_INTEGER },
    { targetCutMs: -1 },
    { targetCutMs: 0.5 },
    { verifyId: 'a'.repeat(129) },
    { pageToken: 'a'.repeat(513) },
    { priority: { scope: 'all', range: '90d' } },
    { known: { epoch: 'epoch', revision: 0, blocks: Array.from({ length: 11 }, () => block) } },
    { known: { epoch: 'epoch', revision: 0, blocks: [{ ...block, path: '/private' }] } },
    { known: { epoch: 'epoch', revision: 0, blocks: [block, block] } },
    { extra: true }
  ]) {
    expect(usageDashboardSyncRequestSchema.safeParse({ ...request, ...invalid }).success).toBe(
      false
    )
  }
  expect(UsageDashboardQueryParams.safeParse({ range: '24h', scope: 'orca' }).success).toBe(true)
  expect(
    UsageDashboardQueryParams.safeParse({ range: '24h', scope: 'orca', action: 'read' }).success
  ).toBe(false)
})

it('strict sync reply rejects unknown fields, mismatched manifest keys and unsafe numbers', () => {
  const entry = {
    scope: 'orca',
    provider: 'codex',
    version: 'abc',
    status: 'ready',
    coverage: 'complete',
    observedAtMs: 10
  }
  const reply = {
    schema: 2,
    state: 'unchanged',
    epoch: 'epoch',
    revision: 1,
    asOfMs: 10,
    indexedAtMs: 10,
    lastReconciledMs: 10,
    zone: 'Asia/Kolkata',
    calendarVersion: 1,
    pricingVersion: 1,
    attributionVersion: 1,
    manifest: [entry],
    replace: [],
    remove: []
  }
  expect(usageDashboardSyncReplySchema.safeParse(reply).success).toBe(true)
  for (const zone of ['UTC', 'Asia/Kolkata', 'Etc/GMT+5', '+05:00', '-08:00', '+05:30']) {
    expect(usageDashboardSyncReplySchema.safeParse({ ...reply, zone }).success).toBe(true)
  }
  for (const invalid of [
    { revision: Number.MAX_SAFE_INTEGER + 1 },
    { asOfMs: Infinity },
    { manifest: [entry, entry] },
    { manifest: [{ ...entry, cwd: '/private' }] },
    { manifest: [{ ...entry, observedAtMs: -1 }] },
    { remove: [{ scope: 'orca', provider: 'codex' }] },
    { job: { id: 'job', state: 'running', retryAfterMs: -1 } },
    { zone: '+24:00' },
    { zone: '-08:60' },
    { zone: '+5:00' },
    { zone: 'UTC:00' },
    { zone: 'Asia//Kolkata' },
    { zone: '/private/path' },
    { sessionId: 'private' }
  ]) {
    expect(usageDashboardSyncReplySchema.safeParse({ ...reply, ...invalid }).success).toBe(false)
  }
})
