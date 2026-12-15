import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createStructuredChatNamingHandler } from './structured-chat-naming'
import { conversationNameSeed } from '../../shared/source-control/ai/generation/conversation-name-generation'
import { createStructuredAgentSessionLogger } from './agent-session-wire/host/structured-agent-session-logger'
import { agentSessionRecordFixture } from './testing/agent-session-record-test-fixture'
import {
  buildAgentSessionContinuationPrompt,
  type AgentSessionContinuationSource
} from '../../shared/agent-session/conversation-context/agent-session-continuation'
import { prepareAiVaultSessionContinuation } from '../../shared/ai-vault/resume/ai-vault-session-continuation'
import { firstStructuredAgentSessionPrompt } from '../../shared/agent-session/requests/structured-agent-session-first-prompt'
import type {
  StructuredChatNameGeneration,
  StructuredChatNamingDeps,
  StructuredChatNamingObservation
} from './conversation-naming/structured-chat-naming-types'
import {
  readStructuredChatNamingTelemetry,
  resetStructuredChatNamingTelemetryForTests
} from './conversation-naming/structured-chat-naming-telemetry'
import {
  createRestTestRig,
  restTestSend,
  REST_TEST_CALLER,
  type RestTestRig
} from './agent-session-wire/host/testing/structured-agent-session-rest-test-rig.test-fixture'
import {
  HOST_TEST_NOW,
  HOST_TEST_SESSION,
  HOST_TEST_THREAD,
  hostTestAttachParams
} from './agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { computeAgentSessionPayloadFingerprint } from '../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import { normalizeSourceControlAiSettings } from '../../shared/source-control/ai/settings/source-control-ai-settings'
import {
  agentJournalSubmissionKey,
  parseAgentJournalItemKey
} from '../../shared/agent-session/journal/agent-session-journal-item-key'

const SESSION = 'session-1'
afterEach(() => vi.useRealTimers())

async function namingRig(
  generate: StructuredChatNamingDeps['generate'],
  observe?: (options: StructuredChatNamingObservation) => void
) {
  const startedAt = HOST_TEST_NOW
  vi.useFakeTimers({ toFake: ['Date'], now: startedAt })
  let rig: RestTestRig
  let naming: ReturnType<typeof createStructuredChatNamingHandler>
  const settings = normalizeSourceControlAiSettings(undefined, undefined)
  settings.modelOverridesByOperation = {
    conversationName: { selectedModelByAgent: { codex: 'gpt-5' } }
  }
  const boot = (overrides: Partial<StructuredChatNamingDeps> = {}) => {
    naming = createStructuredChatNamingHandler({
      getStore: () => rig.store,
      getSettings: () => ({ sourceControlAi: settings }),
      readFirstPrompt: (id, startedAt) => rig.host.namingPrompt.fresh(id, startedAt),
      automaticSessionOwner: (id) => rig.host.namingPrompt.owner(id),
      readJournalFirstPrompt: (id) => rig.host.namingPrompt(id),
      workerTaskTitle: () => null,
      generate,
      now: () => startedAt,
      onNamed: () => {},
      logger: createStructuredAgentSessionLogger(),
      ...overrides
    })
    return naming
  }
  rig = await createRestTestRig({
    onSessionStatusChanged: (summary, options) => {
      naming?.(summary, options)
      observe?.(options)
    }
  })
  const attach = async () => {
    const reply = await rig.host.attach(REST_TEST_CALLER, hostTestAttachParams(null))
    if (!reply.ok) {
      throw new Error(`attach refused: ${reply.refusal.code}`)
    }
    await rig.store.setSessionTabVisibility(HOST_TEST_SESSION, true)
    return reply.fence
  }
  const send = async (fence: number, text?: string) => {
    const { envelope, body } = restTestSend(text ?? '', fence)
    if (text === undefined) {
      body.blocks = [{ type: 'image-ref', path: join(rig.root, 'fixture.png') }]
      envelope.payloadFingerprint = computeAgentSessionPayloadFingerprint({
        method: 'agentSession.send',
        sessionId: HOST_TEST_SESSION,
        fields: { body }
      })
    }
    const reply = await rig.host.send(REST_TEST_CALLER, { envelope, body })
    expect(reply.ok).toBe(true)
    return envelope.clientOperationId
  }
  const settle = async (fence: number, id: string) => {
    const { sessions, clientDelivery } = rig.host.collaboratorsForTests()
    const journal = sessions.get(HOST_TEST_SESSION)!.journal
    const { identity, submittedAt } = await vi.waitFor(async () => {
      const submission = await journal.reads.submission(id)
      if (submission?.dispatchState !== 'accepted') {
        throw new Error(`Submission ${id} has not been accepted`)
      }
      const identity = parseAgentJournalItemKey(submission.providerItemId ?? '')
      if (identity?.provider !== 'codex') {
        throw new Error(`No Codex item for ${id}`)
      }
      return { identity, submittedAt: submission.submittedAt }
    })
    const { turnId } = identity
    await journal.appendItem(
      { provider: 'codex', threadId: HOST_TEST_THREAD, turnId, ordinal: 0 },
      {
        kind: 'turn',
        turnId,
        userItemId: agentJournalSubmissionKey(id),
        state: 'completed',
        outcome: 'success',
        completedAt: rig.clock.now
      },
      { fence, turnScope: { kind: 'thread' } }
    )
    clientDelivery.publishJournal(HOST_TEST_SESSION, journal)
    await clientDelivery.drainStatusWrites()
    return submittedAt
  }
  return {
    rig,
    boot,
    attach,
    send,
    settle,
    startedAt,
    record: () => rig.store.getRecord(HOST_TEST_SESSION)
  }
}

it('wakes once for the first text after an image in the same live chat', async () => {
  const generatedFrom: string[] = []
  const signals = new Set<string>()
  const firstRead = Promise.withResolvers<void>()
  const finishRead = Promise.withResolvers<void>()
  const { rig, boot, attach, send, settle, startedAt, record } = await namingRig(
    async (_record, prompt) => {
      generatedFrom.push(prompt)
      return { name: 'Release plan' }
    },
    (options) => {
      if (!options.replay && options.acceptedSendKey) {
        signals.add(options.acceptedSendKey)
      }
    }
  )
  try {
    const naming = boot({
      readFirstPrompt: async (id, at) => {
        const input = await rig.host.namingPrompt.fresh(id, at)
        if (input.kind === 'waiting') {
          firstRead.resolve()
          await finishRead.promise
        }
        return input
      }
    })
    const fence = await attach()
    const image = await send(fence)
    await vi.waitFor(async () =>
      expect(await rig.host.namingPrompt.fresh(HOST_TEST_SESSION, startedAt)).toEqual({
        kind: 'waiting'
      })
    )
    await firstRead.promise
    expect(record()?.conversationName).toBeUndefined()
    await settle(fence, image)
    await settle(fence, await send(fence, '1️⃣'))
    const sent = await send(fence, 'Plan the release')
    await vi.waitFor(() =>
      expect([...signals].map((signal) => signal.slice(signal.indexOf(':') + 1))).toContain(sent)
    )
    finishRead.resolve()
    await vi.waitFor(() => expect(record()?.conversationName).toBe('Release plan'))
    await send(fence, 'Check the release notes too')
    await rig.host.flushAllStreamedEvents()
    expect(record()?.conversationNameSource).toBeUndefined()
    expect(generatedFrom).toEqual(['Plan the release'])
    expect(naming.activeSessionIds()).toEqual([])
  } finally {
    finishRead.resolve()
    await rig.dispose()
  }
})

it('rejects new automatic work after restart for an older image chat and allows explicit regeneration', async () => {
  const generatedFrom: string[] = []
  const { rig, boot, attach, send, settle, startedAt, record } = await namingRig(
    async (_record, prompt) => {
      generatedFrom.push(prompt)
      return { name: 'Release plan' }
    }
  )
  try {
    const fence = await attach()
    expect(await settle(fence, await send(fence))).toBe(startedAt)
    expect(await rig.host.namingPrompt.fresh(HOST_TEST_SESSION, startedAt)).toEqual({
      kind: 'waiting'
    })
    const restartedAt = HOST_TEST_NOW + 1
    vi.setSystemTime(restartedAt)
    rig.clock.now = restartedAt
    const read = Promise.withResolvers<void>()
    const naming = boot({
      now: () => restartedAt,
      readFirstPrompt: async (id, startedAt) => {
        const input = await rig.host.namingPrompt.fresh(id, startedAt)
        read.resolve()
        return input
      }
    })
    expect(await settle(fence, await send(fence, 'Plan the release'))).toBe(restartedAt)
    await read.promise
    expect(await rig.host.namingPrompt.fresh(HOST_TEST_SESSION, restartedAt)).toEqual({
      kind: 'ineligible'
    })
    expect(record()?.conversationName).toBeUndefined()
    expect(generatedFrom).toEqual([])
    expect(naming.regenerate(HOST_TEST_SESSION)).toBe(true)
    await vi.waitFor(() => expect(record()?.conversationName).toBe('Release plan'))
    expect(generatedFrom).toEqual(['Plan the release'])
  } finally {
    await rig.dispose()
  }
})

it('protects Home, Worker and user titles and preserves an unlocked title after a failed regeneration', async () => {
  const generatedFrom: string[] = []
  const { rig, boot, attach, send, record } = await namingRig(async (_record, prompt) => {
    generatedFrom.push(prompt)
    return { error: 'Generation timed out', errorCode: 'timedOut' }
  })
  try {
    const fence = await attach()
    await send(fence, 'Plan the release')
    await rig.store.setConversationName(HOST_TEST_SESSION, 'Previous title')
    const home = boot({ isBotHomeChat: () => true })
    expect(home.regenerate(HOST_TEST_SESSION)).toBe(false)
    const worker = boot({ isWorkerChat: () => true })
    expect(worker.regenerate(HOST_TEST_SESSION)).toBe(false)
    expect(record()?.conversationName).toBe('Previous title')

    const ordinary = boot()
    expect(ordinary.regenerate(HOST_TEST_SESSION)).toBe(true)
    await vi.waitFor(() =>
      expect(ordinary.failure(HOST_TEST_SESSION)?.message).toBe('Generation timed out')
    )
    expect(ordinary.activeSessionIds()).toEqual([])
    expect(record()?.conversationName).toBe('Previous title')
    expect(generatedFrom).toEqual(['Plan the release'])
    await ordinary.setUserName(HOST_TEST_SESSION, 'Previous title', 'rename')
    expect(ordinary.regenerate(HOST_TEST_SESSION)).toBe(false)
    expect(record()?.conversationNameSource).toBe('user')
  } finally {
    await rig.dispose()
  }
})

it.each(['user rename', 'provider push', 'explicit regeneration', 'clear'] as const)(
  'keeps a delayed automatic result from overwriting a %s',
  async (change) => {
    const launched = Promise.withResolvers<void>()
    const result = Promise.withResolvers<StructuredChatNameGeneration>()
    let runs = 0
    const { rig, boot, attach, send, settle, startedAt, record } = await namingRig(async () => {
      if (++runs === 1) {
        launched.resolve()
        return result.promise
      }
      return { name: 'Requested title' }
    })
    const naming = boot()
    try {
      const fence = await attach()
      const sent = await send(fence, 'Plan the release')
      await launched.promise
      expect(record()?.conversationName).toBe('Plan the release')
      if (change === 'user rename') {
        await naming.setUserName(HOST_TEST_SESSION, 'Plan the release', 'rename')
      } else if (change === 'provider push') {
        expect(await naming.setProviderName(HOST_TEST_SESSION, 'Plan the release')).toBe(true)
      } else if (change === 'explicit regeneration') {
        expect(naming.regenerate(HOST_TEST_SESSION)).toBe(true)
      } else {
        await settle(fence, sent)
        const { envelope } = restTestSend('', fence)
        const command = 'clear'
        envelope.payloadFingerprint = computeAgentSessionPayloadFingerprint({
          method: 'agentSession.conversationCommand',
          sessionId: HOST_TEST_SESSION,
          fields: { command }
        })
        expect(
          await rig.host.conversationCommand(REST_TEST_CALLER, { envelope, command })
        ).toMatchObject({ ok: true })
        expect(record()?.providerContextBoundary).toBeDefined()
        expect(record()?.conversationCommand?.operationId).toBe(envelope.clientOperationId)
        expect(await rig.host.namingPrompt.fresh(HOST_TEST_SESSION, startedAt)).toEqual({
          kind: 'unready'
        })
      }
      const superseded = readStructuredChatNamingTelemetry().codex.casSuperseded
      result.resolve({ name: 'Late title' })
      await vi.waitFor(() =>
        expect(readStructuredChatNamingTelemetry().codex.casSuperseded).toBe(superseded + 1)
      )
      if (change === 'explicit regeneration') {
        await vi.waitFor(() => expect(record()?.conversationName).toBe('Requested title'))
      }
      expect(record()?.conversationName).toBe(
        change === 'clear'
          ? undefined
          : change === 'explicit regeneration'
            ? 'Requested title'
            : 'Plan the release'
      )
      expect(runs).toBe(change === 'explicit regeneration' ? 2 : 1)
    } finally {
      result.resolve(null)
      await rig.dispose()
    }
  }
)

function handOff(source: Partial<AgentSessionContinuationSource>, withNextMessage = false): string {
  return buildAgentSessionContinuationPrompt(
    {
      sourceAgent: 'claude',
      sourceKind: 'chat',
      capturedText: 'user: fix the login redirect\nassistant: patched auth.ts',
      sourceWorkingDirectory: '/repo',
      ...source
    },
    'focused',
    withNextMessage
  )!
}

/** Automatic naming of a chat's first message over a store that answers the CAS as the real one does. */
async function autoName(
  submitted: string,
  generation: StructuredChatNameGeneration = null,
  regenerate = false,
  settings: ReturnType<StructuredChatNamingDeps['getSettings']> = {},
  userRenameBeforeCas?: string
) {
  // The journal reader clamps the prompt it hands to naming.
  const firstPrompt = firstStructuredAgentSessionPrompt([
    {
      itemId: 'u1',
      revision: 1,
      sequence: 1,
      observedAt: 1,
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: submitted }] }
    }
  ])
  let record = agentSessionRecordFixture({ sessionId: SESSION })
  const generatedFrom: string[] = []
  const naming = createStructuredChatNamingHandler({
    getStore: () => ({
      getRecord: (id) => (id === SESSION ? record : null),
      compareAndSetConversationName: async (id, name, expected) => {
        if (expected !== null && userRenameBeforeCas) {
          record = {
            ...record,
            conversationName: userRenameBeforeCas,
            conversationNameSource: 'user'
          }
          return null
        }
        if (id !== SESSION || (record.conversationName ?? null) !== expected) {
          return null
        }
        record = { ...record, conversationName: name ?? undefined }
        return record
      },
      setUserConversationName: async () => {
        throw new Error('not renamed by the user here')
      }
    }),
    getSettings: () => settings,
    readFirstPrompt: async () => firstPrompt,
    readJournalFirstPrompt: async () => firstPrompt,
    workerTaskTitle: () => null,
    generate: async (_record, prompt) => {
      generatedFrom.push(prompt)
      return generation
    },
    onNamed: () => {},
    logger: createStructuredAgentSessionLogger(),
    wait: async () => {}
  })
  naming(
    {
      sessionId: SESSION,
      workspaceId: 'workspace-1',
      agent: 'claude',
      status: 'working',
      latestPrompt: submitted,
      updatedAt: 1
    },
    { replay: false, firstInputSubmissionKey: 'submission-1' }
  )
  // Every dependency settles in microtasks, so one macrotask turn finishes the run.
  await new Promise((resolve) => setTimeout(resolve, 0))
  if (regenerate) {
    naming.regenerate(SESSION)
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  return { name: record.conversationName, generatedFrom }
}

function historyHandOff(title: string): string {
  return buildAgentSessionContinuationPrompt(
    prepareAiVaultSessionContinuation({
      session: {
        agent: 'claude',
        title,
        cwd: '/repo',
        filePath: '/home/u/.claude/projects/repo/s.jsonl',
        lastUserPrompt: 'fix the login redirect',
        previewMessages: [{ role: 'user', text: 'fix the login redirect' }]
      },
      targetWorktreeId: 'w',
      targetWorkspacePath: '/repo'
    }).source,
    'focused'
  )!
}

describe('automatic naming of a hand-off chat', () => {
  it("seeds every hand-off prompt with its source's title and only regenerates a generated name on request", async () => {
    const title = 'Session: `code` 日本語 🚀'
    const prompts = [
      handOff({ sourceTitle: `  ${title}  ` }),
      handOff({ sourceTitle: title }, true),
      handOff({ sourceTitle: title, capturedText: 'x'.repeat(20_000) }),
      handOff({ sourceTitle: title }).replaceAll('\n', '\r\n'),
      historyHandOff(title)
    ]
    for (const prompt of prompts) {
      expect((await autoName(prompt)).name).toBe(title)
      expect(await autoName(prompt, { name: 'Generated' })).toMatchObject({
        name: title,
        generatedFrom: []
      })
      expect((await autoName(prompt, { name: 'Generated' }, true)).name).toBe('Generated')
    }
  })

  it('seeds a hand-off without a usable title as before and names it from the clamped prompt', async () => {
    const prompts = [
      handOff({ sourceTitle: null, capturedText: 'x'.repeat(20_000) }),
      handOff({}, true),
      handOff({ sourceTitle: 'Claude Chat' }),
      handOff({ sourceTitle: null, capturedText: 'Session: injected' })
    ]
    for (const prompt of prompts) {
      expect((await autoName(prompt)).name).toBe(conversationNameSeed(prompt.slice(0, 4000)))
      const generated = await autoName(prompt, { name: 'Generated' }, true)
      expect(generated).toMatchObject({ name: 'Generated', generatedFrom: [prompt.slice(0, 4000)] })
    }
  })

  it('seeds any other first message from its own words', async () => {
    expect((await autoName('Plan the release')).name).toBe('Plan the release')
    const lookalike = handOff({ sourceTitle: 'Not a hand-off' }).replace('\n', '\nextra\n')
    expect((await autoName(lookalike)).name).toMatch(/^Continue work from the prior/)
  })

  it('runs just the explicit generation when regeneration overtakes automatic preparation', async () => {
    const submitted = 'Plan the release'
    const firstPrompt = firstStructuredAgentSessionPrompt([
      {
        itemId: 'u1',
        revision: 1,
        sequence: 1,
        observedAt: 1,
        body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: submitted }] }
      }
    ])
    let record = agentSessionRecordFixture({ sessionId: SESSION })
    let beginRead: (() => void) | undefined
    let finishRead: ((prompt: typeof firstPrompt) => void) | undefined
    const reading = new Promise<void>((resolve) => (beginRead = resolve))
    const prompt = new Promise<typeof firstPrompt>((resolve) => (finishRead = resolve))
    const generatedFrom: string[] = []
    const naming = createStructuredChatNamingHandler({
      getStore: () => ({
        getRecord: (id) => (id === SESSION ? record : null),
        compareAndSetConversationName: async (id, name, expected) => {
          if (id !== SESSION || (record.conversationName ?? null) !== expected) {
            return null
          }
          record = { ...record, conversationName: name ?? undefined }
          return record
        },
        setUserConversationName: async () => {
          throw new Error('not renamed by the user here')
        }
      }),
      getSettings: () => ({}),
      readFirstPrompt: async () => {
        beginRead?.()
        return prompt
      },
      readJournalFirstPrompt: async () => firstPrompt,
      workerTaskTitle: () => null,
      generate: async (_record, text) => {
        generatedFrom.push(text)
        return null
      },
      onNamed: () => {},
      logger: createStructuredAgentSessionLogger(),
      wait: async () => {}
    })
    naming(
      {
        sessionId: SESSION,
        workspaceId: 'workspace-1',
        agent: 'claude',
        status: 'working',
        latestPrompt: submitted,
        updatedAt: 1
      },
      { replay: false, firstInputSubmissionKey: 'submission-1' }
    )
    await reading
    naming.regenerate(SESSION)
    finishRead?.(firstPrompt)
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(record.conversationName).toBeUndefined()
    expect(generatedFrom).toEqual([submitted])
  })

  it('seeds a hand-off whose source chat was itself named with the opening seed', async () => {
    // Chaining hand-offs: the source chat's stored title is the seed, not a real name. A next-message
    // hand-off opens differently, so inheriting that title would leak the earlier boilerplate.
    const seed = conversationNameSeed(
      'Continue work from the prior Orca session using the context below.'
    )!
    const prompt = handOff({ sourceTitle: seed }, true)
    expect((await autoName(prompt)).name).toBe(conversationNameSeed(prompt.slice(0, 4000)))
    expect((await autoName(prompt)).name).not.toBe(seed)
  })

  it('keeps automatic generation for a configured conversation-name recipe', async () => {
    const before = readStructuredChatNamingTelemetry().other
    expect(
      await autoName('Plan the release', { name: 'Generated' }, false, {
        sourceControlAi: {
          enabled: true,
          actions: { conversationName: { commandInputTemplate: 'Name: {firstPrompt}' } },
          agentId: 'claude',
          selectedModelByAgent: {},
          selectedThinkingByModel: {},
          customAgentCommand: '',
          instructionsByOperation: {}
        }
      })
    ).toMatchObject({ name: 'Generated', generatedFrom: ['Plan the release'] })
    expect(readStructuredChatNamingTelemetry().other).toMatchObject({
      freshEligible: before.freshEligible + 1,
      seedWritten: before.seedWritten + 1,
      gateAllowed: before.gateAllowed + 1,
      casApplied: before.casApplied + 1
    })
  })

  it('counts a superseded title CAS while preserving a user rename that beats the write', async () => {
    resetStructuredChatNamingTelemetryForTests()
    try {
      expect(
        await autoName('Plan the release', { name: 'Generated' }, true, {}, 'My release name')
      ).toEqual({ name: 'My release name', generatedFrom: ['Plan the release'] })
      expect(readStructuredChatNamingTelemetry().other).toMatchObject({
        freshEligible: 1,
        seedWritten: 1,
        gateBlocked: 1,
        casApplied: 0,
        casSuperseded: 1
      })
    } finally {
      resetStructuredChatNamingTelemetryForTests()
    }
  })

  it('keeps the default recipe default when its agent or arguments are reset', async () => {
    for (const recipe of [{ agentId: null }, { agentArgs: '' }]) {
      expect(
        await autoName('Plan the release', { name: 'Generated' }, false, {
          sourceControlAi: {
            enabled: true,
            actions: { conversationName: recipe },
            agentId: null,
            selectedModelByAgent: {},
            selectedThinkingByModel: {},
            customAgentCommand: '',
            instructionsByOperation: {}
          }
        })
      ).toMatchObject({ name: 'Plan the release', generatedFrom: [] })
    }
  })

  it('keeps automatic generation for a model-only naming recipe', async () => {
    expect(
      await autoName('Plan the release', { name: 'Generated' }, false, {
        sourceControlAi: {
          enabled: true,
          agentId: null,
          selectedModelByAgent: {},
          selectedThinkingByModel: {},
          modelOverridesByOperation: {
            conversationName: { selectedModelByAgent: { claude: 'haiku' } }
          },
          customAgentCommand: '',
          instructionsByOperation: {}
        }
      })
    ).toMatchObject({ name: 'Generated', generatedFrom: ['Plan the release'] })
  })
})
