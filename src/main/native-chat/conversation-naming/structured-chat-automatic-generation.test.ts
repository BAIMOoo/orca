import { expect, it } from 'vitest'
import { agentSessionRecordFixture } from '../testing/agent-session-record-test-fixture'
import { keepsAutomaticGeneration } from './structured-chat-automatic-generation'
import type { SourceControlAiModelChoice } from '../../../shared/source-control/ai/settings/source-control-ai-settings-types'
import { normalizeSourceControlAiSettings } from '../../../shared/source-control/ai/settings/source-control-ai-settings'

it('requires a model choice for this provider on this execution host', () => {
  const local = agentSessionRecordFixture({ sessionId: 'chat', provider: 'codex' })
  const remote = { ...local, location: { ...local.location, executionHostId: 'ssh:work' as const } }
  const allowed = (conversationName: SourceControlAiModelChoice, record = local) =>
    keepsAutomaticGeneration(
      {
        sourceControlAi: {
          ...normalizeSourceControlAiSettings(undefined, undefined),
          modelOverridesByOperation: { conversationName }
        }
      },
      record
    )
  expect(allowed({ selectedModelByAgent: { antigravity: 'gemini' } })).toBe(false)
  expect(allowed({ selectedModelByAgentByHost: { local: {} } })).toBe(false)
  expect(allowed({ selectedThinkingByModel: { 'gpt-5': 'high' } })).toBe(false)
  expect(allowed({ selectedModelByAgent: { codex: '  ' } })).toBe(false)
  expect(allowed({ selectedModelByAgent: { codex: 'gpt-5' } })).toBe(true)
  expect(allowed({ selectedModelByAgent: { codex: 'gpt-5' } }, remote)).toBe(false)
  expect(allowed({ selectedModelByAgentByHost: { 'ssh:work': { codex: 'gpt-5' } } }, remote)).toBe(
    true
  )
})
