// @orca-isolated-worker -- Owns the structured host and its temporary SQLite journal workers.
import { existsSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { testOrcaSessionId } from '../../../../shared/agent-session/identity/orca-session-address-test-fixture'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { getStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { createStructuredAgentSessionLogger } from '../../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import {
  getProfileUserDataPath,
  initOrcaProfilePaths
} from '../../../orca-profiles/profile-storage-paths'
import { partialRuntimeStore } from '../../construction/test-context/runtime-store-partial-fixture'
import { OrcaRuntimeService } from '../../orca-runtime'
import { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import { orchestrationDbFile } from '../../orchestration/db/orchestration-db-file'
import {
  mintStructuredWorkerHandle,
  mintStructuredWorkerPaneKey,
  structuredWorkerProcessIncarnation
} from '../../orchestration/terminal-authority/structured-sessions/structured-worker-identity'
import { seedTestAgentSessionRecordStore } from '../records/agent-session-record-store-persistence.test-fixture'
import { openTestAgentSessionRecordStoreSlot } from '../records/agent-session-record-store-test-harness'
import { stopStructuredAgentSessionRuntime } from './structured-agent-session-runtime'

const CHAT = testOrcaSessionId('11111111-1111-4111-8111-111111111111')
const WORKER = testOrcaSessionId('22222222-2222-4222-8222-222222222222')

async function withColdHost(
  check: (
    host: NonNullable<ReturnType<typeof getStructuredAgentSessionHost>>
  ) => void | Promise<void>
) {
  const runtime = new OrcaRuntimeService(partialRuntimeStore())
  try {
    await openTestAgentSessionRecordStoreSlot({
      stateDirectory: getProfileUserDataPath(),
      hostId: 'local',
      legacySessionTabIds: [],
      teammateHomeBots: () => [],
      logger: createStructuredAgentSessionLogger()
    })
    await runtime.ensureStructuredAgentSessionHost()
    const host = getStructuredAgentSessionHost()
    if (!host) {
      throw new Error('The structured agent session host did not start')
    }
    await check(host)
  } finally {
    await stopStructuredAgentSessionRuntime()
    await runtime.maintainOrchestrationDbForQuit(false)
    runtime.getExistingOrchestrationDbForReceipts()?.close()
  }
}

// Two cold host starts open and close real SQLite journal workers on shared runners.
it('protects a completed worker title on a cold host while allowing regeneration with no orchestration database', async () => {
  initOrcaProfilePaths()
  const directory = getProfileUserDataPath()
  const path = orchestrationDbFile(directory)
  await seedTestAgentSessionRecordStore(directory, {
    records: [CHAT, WORKER].map((sessionId) => ({
      ...agentSessionRecordFixture(
        agentSessionLeaseFixture({
          sessionId,
          ownerProcess: null,
          reservedSpawnToken: null,
          claimStatus: 'released'
        })
      ),
      conversationName: sessionId === WORKER ? 'Audit release' : 'Release notes'
    }))
  })

  await withColdHost(async (host) => {
    expect(existsSync(path)).toBe(false)
    expect(host.regenerateConversationName(CHAT)).toBe(true)
    await vi.waitFor(() => expect(host.deps.conversationNaming?.activeSessionIds()).toEqual([]))
    expect(existsSync(path)).toBe(false)
  })

  const db = new OrchestrationDb(path)
  try {
    const run = db.createRun({
      objective: 'Ship release',
      coordinatorHandle: null,
      coordinatorPaneKey: null
    })
    const task = db.createTask({ runId: run.id, spec: 'Audit release' })
    const dispatch = db.createDispatchContext({
      taskId: task.id,
      assigneeHandle: mintStructuredWorkerHandle(),
      assigneePaneKey: mintStructuredWorkerPaneKey(WORKER),
      processIncarnation: structuredWorkerProcessIncarnation(WORKER),
      creator: { kind: 'system' },
      maxDepth: 1
    })
    db.completeDispatch(dispatch.id)
  } finally {
    db.close()
  }

  await withColdHost((host) => {
    expect(host.regenerateConversationName(WORKER)).toBe(false)
    expect(host.deps.store.getRecord(WORKER)?.conversationName).toBe('Audit release')
  })
}, 90_000)
