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
import { AcpLaunchGate } from '../launch/acp-launch-gate'
import { FakeAcpChild } from '../process/testing/acp-scripted-connection.test-fixture'
import { AcpTextTasks } from './acp-text-task'
import type { AcpTextTaskSkipReason } from './acp-text-task-launch'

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

it('reports pre-spawn skip diagnostics for missing home, missing invocation, launch gate, and stale cancellation', async () => {
  vi.mocked(agyCredentialPresence).mockResolvedValue('present')
  const directory = await mkdtemp(join(tmpdir(), 'orca-naming-skip-reasons-'))
  try {
    const accountHome = antigravityHostAccountHome(directory)
    const connect = vi.fn()

    // 1. launch-command-missing when textTaskLaunch is absent.
    const missingLaunchTasks = new AcpTextTasks({
      spec: ANTIGRAVITY_LAUNCH_SPEC,
      dataDirectory: directory,
      connect
    })
    const missingReasons: AcpTextTaskSkipReason[] = []
    await expect(
      missingLaunchTasks.generate({
        agent: 'antigravity',
        accountHome,
        prompt: 'Name this chat',
        onSkip: (reason) => missingReasons.push(reason)
      })
    ).rejects.toThrow('Native text task launch is unavailable')
    expect(missingReasons).toEqual(['launch-command-missing'])

    // 2. no-text-task-home when keepsEverySession is true without a textTaskHome factory.
    const noHomeTasks = new AcpTextTasks({
      spec: { ...ANTIGRAVITY_LAUNCH_SPEC, textTaskHome: undefined },
      dataDirectory: directory,
      textTaskLaunch: {
        resolveEnvironment: async () => ({ HOME: directory, USERPROFILE: directory, PATH: '' }),
        resolveCommand: () => join(directory, 'bin', 'agy'),
        dataDirectory: directory
      },
      connect
    })
    const noHomeReasons: AcpTextTaskSkipReason[] = []
    expect(
      await noHomeTasks.generate({
        agent: 'antigravity',
        accountHome,
        prompt: 'Name this chat',
        onSkip: (reason) => noHomeReasons.push(reason)
      })
    ).toBeNull()
    expect(noHomeReasons).toEqual(['no-text-task-home'])

    // 3. launch-gate-rejected when launchGate is operating.
    const gate = new AcpLaunchGate('Antigravity')
    const gatedTasks = new AcpTextTasks({
      spec: { ...ANTIGRAVITY_LAUNCH_SPEC, launchGate: gate },
      dataDirectory: directory,
      textTaskLaunch: {
        resolveEnvironment: async () => ({ HOME: directory, USERPROFILE: directory, PATH: '' }),
        resolveCommand: () => join(directory, 'bin', 'agy'),
        dataDirectory: directory
      },
      connect
    })
    const gateReasons: AcpTextTaskSkipReason[] = []
    await gate.run(
      async () => {},
      async () => {
        await expect(
          gatedTasks.generate({
            agent: 'antigravity',
            accountHome,
            prompt: 'Name this chat',
            onSkip: (reason) => gateReasons.push(reason)
          })
        ).rejects.toThrow()
      }
    )
    expect(gateReasons).toEqual(['launch-gate-rejected'])

    // 4. stale-or-cancelled when shouldExecute returns false before spawn.
    const staleTasks = new AcpTextTasks({
      spec: ANTIGRAVITY_LAUNCH_SPEC,
      dataDirectory: directory,
      textTaskLaunch: {
        resolveEnvironment: async () => ({ HOME: directory, USERPROFILE: directory, PATH: '' }),
        resolveCommand: () => join(directory, 'bin', 'agy'),
        resolveCommandSettings: () => ({ antigravityChatAuth: { method: 'oauth-personal' } }),
        dataDirectory: directory
      },
      connect
    })
    const staleReasons: AcpTextTaskSkipReason[] = []
    expect(
      await staleTasks.generate({
        agent: 'antigravity',
        accountHome,
        prompt: 'Name this chat',
        shouldExecute: () => false,
        onSkip: (reason) => staleReasons.push(reason)
      })
    ).toBeNull()
    expect(staleReasons).toEqual(['stale-or-cancelled'])
    expect(connect).not.toHaveBeenCalled()
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
