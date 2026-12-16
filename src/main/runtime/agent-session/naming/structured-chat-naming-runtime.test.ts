import { describe, expect, it, vi } from 'vitest'
import { reportAcpTextTaskSkipReason } from '../../../acp/text-task/acp-text-task-launch'
import { getStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { structuredChatNamingDeps } from './structured-chat-naming-runtime'
import {
  readStructuredChatNamingTelemetry,
  resetStructuredChatNamingTelemetryForTests
} from '../../../native-chat/conversation-naming/structured-chat-naming-telemetry'

vi.mock('../../../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: vi.fn()
}))

describe('Antigravity chat naming consent', () => {
  it('runs agy only while the person has opted in', async () => {
    resetStructuredChatNamingTelemetryForTests()
    const generateText = vi.fn(
      async (_input: { shouldExecute?: () => boolean }): Promise<string | null> => 'Fix login'
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: naming reads only the adapter's generateText
    vi.mocked(getStructuredAgentSessionHost).mockReturnValue({
      deps: { adapter: { generateText } }
    } as never)
    const settings: { antigravityChatNaming?: boolean } = {}
    const deps = structuredChatNamingDeps(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these settings fall back to defaults
      () => ({ getSettings: () => settings }) as never,
      {
        resolveWorkspace: async () => ({ path: '/repo', executionHostId: LOCAL_EXECUTION_HOST_ID }),
        resolveNamingEnvironment: async () => ({}),
        getAgentEnvResolvers: () => undefined,
        workerTaskTitle: () => null,
        retitleOpenTab: () => {}
      },
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: naming only warns
      { warn: vi.fn() } as never
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: naming reads only these record fields
    const record = {
      sessionId: 'chat-1',
      provider: 'antigravity',
      accountHome: { variable: 'GEMINI_HOME', path: '/home/me/.gemini' },
      location: { workspaceId: 'ws-1', executionHostId: LOCAL_EXECUTION_HOST_ID, wslDistro: null }
    } as never

    expect(await deps.generate(record, 'the login button does nothing')).toBeNull()
    expect(generateText).not.toHaveBeenCalled()

    settings.antigravityChatNaming = true
    expect(await deps.generate(record, 'the login button does nothing')).toEqual({
      name: 'Fix login'
    })
    const { shouldExecute } = generateText.mock.calls[0]![0]
    expect(shouldExecute?.()).toBe(true)
    // Turning it off stops a run that hasn't sent its prompt yet.
    settings.antigravityChatNaming = false
    expect(shouldExecute?.()).toBe(false)

    settings.antigravityChatNaming = true
    generateText.mockResolvedValueOnce('\n\t')
    expect(await deps.generate(record, 'the login button does nothing')).toMatchObject({
      errorCode: 'antigravityFailed'
    })
    generateText.mockResolvedValueOnce(null).mockResolvedValueOnce(null)
    expect(await deps.generate(record, 'the login button does nothing')).toBeNull()
    expect(await deps.generate(record, 'the login button does nothing', () => false)).toBeNull()
    settings.antigravityChatNaming = true
    generateText.mockImplementationOnce(async ({ shouldExecute: beforePrompt }) => {
      settings.antigravityChatNaming = false
      return beforePrompt?.() ? 'Late title' : null
    })
    expect(await deps.generate(record, 'the login button does nothing')).toBeNull()
    expect(readStructuredChatNamingTelemetry().antigravity).toMatchObject({
      launchRejected: 2,
      generated: 1,
      emptyOrSanitized: 1,
      failed: 0,
      cancelled: 2
    })
    resetStructuredChatNamingTelemetryForTests()
  })

  it('propagates native-acp admission denial, launch gate, timeout, opt-in, unsupported-agent, and remote-host diagnostics to the observer', async () => {
    const generateText = vi.fn<() => Promise<string | null>>()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: naming reads only adapter.generateText
    vi.mocked(getStructuredAgentSessionHost).mockReturnValue({
      deps: { adapter: { generateText } }
    } as never)
    const settings: { antigravityChatNaming?: boolean } = { antigravityChatNaming: true }
    const deps = structuredChatNamingDeps(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: settings fall back to defaults
      () => ({ getSettings: () => settings }) as never,
      {
        resolveWorkspace: async () => ({ path: '/repo', executionHostId: LOCAL_EXECUTION_HOST_ID }),
        resolveNamingEnvironment: async () => ({}),
        getAgentEnvResolvers: () => undefined,
        workerTaskTitle: () => null,
        retitleOpenTab: () => {}
      },
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: naming warns on errors
      { warn: vi.fn(), error: vi.fn() } as never
    )
    const makeRecord = (provider: string, wslDistro: string | null = null) =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: naming reads only these fields
      ({
        sessionId: 'chat-diag',
        provider,
        accountHome: { variable: 'GEMINI_HOME', path: '/home/me/.gemini' },
        location: { workspaceId: 'ws-1', executionHostId: LOCAL_EXECUTION_HOST_ID, wslDistro }
      }) as never

    const capture = async (record: ReturnType<typeof makeRecord>) => {
      const seen: { route?: string; skip?: string; failure?: string } = {}
      const result = await deps.generate(record, 'Hello world', undefined, {
        onRoute: (route) => {
          seen.route = route
        },
        onSkip: (reason) => {
          seen.skip = reason
        },
        onFailureReason: (reason) => {
          seen.failure = reason
        }
      })
      return { result, seen }
    }

    // 1. admission-denied:file-gateway-configured from ACP text-task AsyncLocalStorage
    generateText.mockImplementationOnce(async () => {
      reportAcpTextTaskSkipReason('admission-denied:file-gateway-configured')
      return null
    })
    expect(await capture(makeRecord('antigravity'))).toEqual({
      result: null,
      seen: { route: 'native-acp', skip: 'admission-denied:file-gateway-configured' }
    })

    // 2. launch-gate-rejected thrown by ACP text-task converts into skipped diagnostic
    generateText.mockImplementationOnce(async () => {
      reportAcpTextTaskSkipReason('launch-gate-rejected')
      throw new Error('accountSwitchInProgress')
    })
    expect(await capture(makeRecord('antigravity'))).toEqual({
      result: null,
      seen: { route: 'native-acp', skip: 'launch-gate-rejected' }
    })

    // 3. timeout error surfaces timeout failure reason
    generateText.mockRejectedValueOnce(new Error('Chat naming timed out'))
    expect(await capture(makeRecord('antigravity'))).toMatchObject({
      result: { errorCode: 'antigravityFailed' },
      seen: { route: 'native-acp', failure: 'timeout' }
    })

    // 4. opt-in-disabled
    settings.antigravityChatNaming = false
    expect(await capture(makeRecord('antigravity'))).toEqual({
      result: null,
      seen: { route: 'none', skip: 'opt-in-disabled' }
    })

    // 5. unsupported-agent
    expect(await capture(makeRecord('cursor'))).toEqual({
      result: null,
      seen: { route: 'none', skip: 'unsupported-agent' }
    })

    // 6. remote-or-wsl-host
    expect(await capture(makeRecord('antigravity', 'Ubuntu'))).toEqual({
      result: null,
      seen: { route: 'none', skip: 'remote-or-wsl-host' }
    })
  })
})
