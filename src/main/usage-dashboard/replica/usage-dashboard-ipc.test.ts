import { expect, it, vi } from 'vitest'
import { usageDashboardWriteReplicaSchema } from '../../../shared/usage-dashboard/replica-protocol'
import { createUsageService } from '../../backend/usage-service'
import { createTestUsageStoreHost } from '../../usage/usage-store-host-test-fixture'
import { registerUsageDashboardHandler } from '../usage-dashboard-ipc'
import { event, ledgerFixture, source, targets, writeEvents } from '../project/ledger-fixture'
import { publishUsageDashboard } from '../project/block-publisher'

const { handlers } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, params: unknown) => Promise<unknown>>()
}))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, params: unknown) => Promise<unknown>) =>
      handlers.set(channel, handler)
  }
}))
vi.mock('../../backend-desktop/backend-desktop-capabilities', () => ({
  backendDocumentRole: () => 'main'
}))

it('validates-replica-schemas-sender-and-allowlist', async () => {
  const fixture = ledgerFixture()
  const usage = createUsageService(createTestUsageStoreHost({ userDataPath: fixture.directory }))
  try {
    const nowMs = Date.parse('2026-12-18T10:43:00Z')
    writeEvents(fixture.ledger, source('codex', 'fixture'), [
      event('codex', 'event', nowMs, 'gpt-5')
    ])
    const snapshot = publishUsageDashboard(fixture.db, {
      nowMs,
      indexedAtMs: nowMs,
      lastReconciledMs: nowMs,
      targets: targets(['orca']).filter((target) => target.provider === 'codex')
    })
    const { manifest: _manifest, ...publication } = snapshot.publication
    const block = snapshot.blocks[0]
    const replica = {
      kind: 'v2',
      block,
      publication,
      status: 'ready',
      observedAtMs: nowMs,
      verifiedAtMs: nowMs
    }
    const binding = {
      profileId: 'profile',
      tenantKey: 'tenant',
      hostIdentity: 'host',
      pairingEpoch: 'one',
      authEpoch: 'one'
    }
    const request = { binding, replica }
    expect(usageDashboardWriteReplicaSchema.safeParse(request).success).toBe(true)
    for (const key of ['cwd', 'recentSessions', 'projectBreakdown']) {
      expect(
        usageDashboardWriteReplicaSchema.safeParse({
          binding,
          replica: { ...replica, block: { ...block, [key]: [] } }
        }).success
      ).toBe(false)
    }
    const unsafe = structuredClone(request)
    unsafe.replica.block.windows['24h'].models[0].rawModels = ['C:/private/model']
    expect(usageDashboardWriteReplicaSchema.safeParse(unsafe).success).toBe(false)
    registerUsageDashboardHandler()
    expect([...handlers.keys()]).toHaveLength(7)
    const sender = { mainFrame: {} }
    for (const handler of handlers.values()) {
      await expect(handler({ sender, senderFrame: {} }, request)).rejects.toThrow(
        'This document cannot query Orca usage.'
      )
    }
    await expect(
      handlers.get('usage-dashboard:replica-write')!(
        { sender, senderFrame: sender.mainFrame },
        unsafe
      )
    ).rejects.toThrow()
    for (const method of [
      'usage.dashboard.setAllScopeAdmitted',
      'usage.dashboard.sync',
      'usage-dashboard:replica-read',
      'usage-dashboard:replica-write',
      'usage-dashboard:replica-clear-all'
    ]) {
      await expect(usage.invoke(method, request, false)).rejects.toThrow(
        'This usage operation is not supported.'
      )
    }
  } finally {
    await usage.stop()
    fixture.close()
  }
})
