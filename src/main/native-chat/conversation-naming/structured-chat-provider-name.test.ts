import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../shared/bots/bot.test-fixture'
import { createGlobalSettingsFixture } from '../../../shared/settings/global-settings-test-fixture'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { AcpSessionTitleTracker } from '../../acp/timeline/acp-session-title'
import { structuredChatNamingDeps } from '../../runtime/agent-session/naming/structured-chat-naming-runtime'
import { seedTestAgentSessionRecordStore } from '../../runtime/agent-session/records/agent-session-record-store-persistence.test-fixture'
import {
  closeTestAgentSessionRecordStores,
  openTestAgentSessionRecordStore
} from '../../runtime/agent-session/records/agent-session-record-store-test-harness'
import { getStructuredAgentSessionHost } from '../agent-session-wire/host/structured-agent-session-registry'
import { agentSessionRecordFixture } from '../testing/agent-session-record-test-fixture'
import { createStructuredChatProviderNamer } from './structured-chat-provider-name'
import {
  readStructuredChatNamingTelemetry,
  resetStructuredChatNamingTelemetryForTests
} from './structured-chat-naming-telemetry'

vi.mock('../agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: vi.fn()
}))

it('accepts ACP titles for a Bot Topic while preserving both Homes, their /clear successors, and user locks', async () => {
  const topic = '00000000-0000-4000-8000-0000000000a1'
  const owner = '00000000-0000-4000-8000-0000000000b1'
  const ownerCleared = '00000000-0000-4000-8000-0000000000b2'
  const teammate = '00000000-0000-4000-8000-0000000000c1'
  const teammateCleared = '00000000-0000-4000-8000-0000000000c2'
  const userNamed = '00000000-0000-4000-8000-0000000000d1'
  const bot = makeTestBot({
    folderWorkspaceId: 'bot-home',
    chatSessionId: owner,
    shares: [
      {
        kind: 'account',
        shareId: 'share-a',
        accountId: 'account-a',
        name: 'Alice',
        email: 'alice@example.com',
        addedAt: 1,
        acceptedAt: 2,
        homeSessionId: teammate
      }
    ]
  })
  const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
  const stateDirectory = await mkdtemp(join(tmpdir(), 'orca-provider-naming-'))
  try {
    resetStructuredChatNamingTelemetryForTests()
    const cases = [
      { id: topic },
      { id: owner, next: ownerCleared },
      { id: ownerCleared },
      { id: teammate, next: teammateCleared },
      { id: teammateCleared },
      { id: userNamed }
    ]
    await seedTestAgentSessionRecordStore(stateDirectory, {
      records: cases.map(({ id, next }) =>
        agentSessionRecordFixture({
          sessionId: id,
          provider: 'antigravity',
          accountHome: { variable: 'GEMINI_HOME', path: stateDirectory },
          location: { workspaceId },
          conversationName: id === userNamed ? 'My saved name' : 'Initial title',
          ...(id === userNamed && { conversationNameSource: 'user' }),
          ...(next && {
            conversationCommand: {
              command: 'clear',
              state: 'completed',
              replacementSessionId: next,
              operationId: `clear-${id}`,
              callerKey: 'caller',
              phase: 'committed'
            }
          })
        })
      )
    })
    const store = await openTestAgentSessionRecordStore(stateDirectory)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this path reads the real store from the host
    vi.mocked(getStructuredAgentSessionHost).mockReturnValue({
      deps: { store, isBotHome: (id: string) => id === workspaceId }
    } as never)
    const deps = structuredChatNamingDeps(
      () => ({ getBots: () => [bot], getSettings: () => createGlobalSettingsFixture() }),
      {
        resolveWorkspace: async () => ({ path: stateDirectory, executionHostId: 'local' }),
        resolveNamingEnvironment: async () => ({}),
        getAgentEnvResolvers: () => undefined,
        workerTaskTitle: () => null,
        retitleOpenTab: () => {}
      },
      { warn: () => {}, error: () => {} }
    )
    const setProviderName = createStructuredChatProviderNamer(
      deps,
      () => {},
      () => {}
    )
    const tracker = new AcpSessionTitleTracker()
    for (const { id } of cases) {
      const adoption = Promise.withResolvers<boolean>()
      tracker.observeUpdate({
        sessionId: id,
        providerSessionId: id,
        update: { sessionUpdate: 'session_info_update', title: 'Release checklist' },
        live: true,
        resumed: false,
        requestedRename: null,
        onTitleChanged: (sessionId, title) => {
          const applied = setProviderName(sessionId, title)
          void applied.then(adoption.resolve, adoption.reject)
          return applied
        }
      })
      expect(await adoption.promise, id).toBe(id === topic)
      expect(store.getRecord(id)?.conversationName, id).toBe(
        id === topic ? 'Release checklist' : id === userNamed ? 'My saved name' : 'Initial title'
      )
    }
    expect(await setProviderName(topic, '\n\t')).toBe(false)
    expect(store.getRecord(topic)?.conversationNameSource).toBeUndefined()
    expect(store.getRecord(userNamed)?.conversationNameSource).toBe('user')
    expect(readStructuredChatNamingTelemetry().antigravity).toMatchObject({
      providerAdopted: 1,
      providerIgnored: 6
    })
  } finally {
    vi.mocked(getStructuredAgentSessionHost).mockReset()
    resetStructuredChatNamingTelemetryForTests()
    await closeTestAgentSessionRecordStores()
    await rm(stateDirectory, { recursive: true, force: true })
  }
})
