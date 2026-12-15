import { DEFAULT_SOURCE_CONTROL_ACTION_COMMAND_TEMPLATES } from '../../../shared/source-control/ai/recipes/source-control-ai-actions'
import type { AgentSessionRecord } from '../../../shared/agent-session/lifecycle/agent-session-record'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { getRepoCommitMessageModelDiscoveryHostKey } from '../../../shared/source-control/ai/generation/commit-message-host-key'
import { readSourceControlAiModelChoiceForHost } from '../../../shared/source-control/ai/settings/source-control-ai-model-selection'
import { isTuiAgent } from '../../../shared/agent-launch/catalog/tui-agent-config'

export function keepsAutomaticGeneration(
  settings: Pick<GlobalSettings, 'sourceControlAi' | 'antigravityChatNaming'>,
  record: AgentSessionRecord
): boolean {
  if (record.provider === 'antigravity' && settings.antigravityChatNaming === true) {
    return true
  }
  const recipe = settings.sourceControlAi?.actions?.conversationName
  const model =
    isTuiAgent(record.provider) &&
    readSourceControlAiModelChoiceForHost(
      settings.sourceControlAi?.modelOverridesByOperation?.conversationName,
      getRepoCommitMessageModelDiscoveryHostKey(record.location),
      record.provider
    )
  return (
    (typeof model === 'string' && !!model.trim()) ||
    (!!recipe &&
      (recipe.agentId != null ||
        !!recipe.agentArgs?.trim() ||
        (recipe.commandInputTemplate !== undefined &&
          recipe.commandInputTemplate !==
            DEFAULT_SOURCE_CONTROL_ACTION_COMMAND_TEMPLATES.conversationName)))
  )
}
