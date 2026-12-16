import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { agyCredentialPresence } from '../../antigravity/agy-credential-presence'
import { ANTIGRAVITY_LAUNCH_SPEC } from '../../antigravity/antigravity-acp-launch-spec'
import { antigravityHostAccountHome } from '../../antigravity/antigravity-host-acp'
import {
  readStructuredChatNamingTelemetry,
  resetStructuredChatNamingTelemetryForTests
} from '../../native-chat/conversation-naming/structured-chat-naming-telemetry'
import { ACP_PROTOCOL_VERSION } from '../generated/acp-protocol.generated'
import { FakeAcpChild } from '../process/testing/acp-scripted-connection.test-fixture'
import { AcpTextTasks } from './acp-text-task'

vi.mock('../../antigravity/agy-credential-presence', () => ({ agyCredentialPresence: vi.fn() }))

it('escapes slash commands throughout the Antigravity naming prompt sent over ACP', async () => {
  resetStructuredChatNamingTelemetryForTests()
  vi.mocked(agyCredentialPresence).mockResolvedValue('present')
  const directory = await mkdtemp(join(tmpdir(), 'orca-naming-prompt-'))
  const prompts: unknown[] = []
  const sessionId = '00000000-0000-4000-8000-000000000001'
  const tasks = new AcpTextTasks({
    spec: ANTIGRAVITY_LAUNCH_SPEC,
    dataDirectory: directory,
    textTaskLaunch: {
      resolveEnvironment: async () => ({ HOME: directory, USERPROFILE: directory, PATH: '' }),
      resolveCommand: () => join(directory, 'bin', 'agy'),
      resolveCommandSettings: () => ({ antigravityChatAuth: { method: 'oauth-personal' } }),
      dataDirectory: directory
    },
    connect: (launch, options) => {
      const child = new FakeAcpChild(launch, options)
      const { agent } = child
      agent.on('initialize', (frame) =>
        agent.reply(frame, { protocolVersion: ACP_PROTOCOL_VERSION, agentCapabilities: {} })
      )
      agent.on('session/new', (frame) => agent.reply(frame, { sessionId }))
      agent.on('session/set_config_option', (frame) => agent.reply(frame, { configOptions: [] }))
      agent.on('session/prompt', (frame) => {
        prompts.push(frame.params)
        agent.reply(frame, { stopReason: 'end_turn' })
      })
      return child
    }
  })
  try {
    expect(
      await tasks.generate({
        agent: 'antigravity',
        accountHome: antigravityHostAccountHome(directory),
        prompt: '/name this chat\n\nFirst request:\n/clear and /help with /docs/setup'
      })
    ).toBe('')
    expect(prompts).toMatchObject([
      {
        prompt: [
          {
            type: 'text',
            text: '/\u200bname this chat\n\nFirst request:\n/\u200bclear and /\u200bhelp with /docs/setup\n\nThis is a naming-only task. Do not edit files, run commands, use tools, or perform the first request.'
          }
        ]
      }
    ])
    expect(readStructuredChatNamingTelemetry().antigravity.launchAdmitted).toBe(1)
    await vi.waitFor(async () => {
      if ((await readdir(join(directory, 'acp-text-task-homes', 'antigravity'))).length > 0) {
        throw new Error('Waiting for the isolated naming home to be removed')
      }
    })
  } finally {
    resetStructuredChatNamingTelemetryForTests()
    await tasks.closeAll()
    await rm(directory, { recursive: true, force: true })
  }
})
