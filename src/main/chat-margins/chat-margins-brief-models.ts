import type {
  ChatMarginBriefModelOption,
  ChatMarginGenerateBriefRequest
} from '../../shared/chat-margins'
import type { TuiAgent } from '../../shared/agent-launch/catalog/tui-agent'
import {
  getCommitMessageAgentCapability,
  isNamingOnlyTextAgent,
  listCommitMessageAgentIds
} from '../../shared/source-control/ai/generation/commit-message-agent-spec'
import { LOCAL_COMMIT_MESSAGE_HOST_KEY } from '../../shared/source-control/ai/generation/commit-message-host-key'
import { normalizeSourceControlAiSettings } from '../../shared/source-control/ai/settings/source-control-ai-settings'
import { getTextGenerationModels } from '../../shared/source-control/ai/settings/source-control-ai-model-selection'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import { detectInstalledAgentsWithShellPathHydration } from '../preflight/installed-agent-detection'

type BriefSettings = Pick<
  GlobalSettings,
  | 'sourceControlAi'
  | 'commitMessageAi'
  | 'agentCmdOverrides'
  | 'disabledTuiAgents'
  | 'defaultTuiAgent'
>

export type BriefModel = ChatMarginBriefModelOption & {
  agentId: TuiAgent
  model: string
  thinkingLevel?: string
}

const EPHEMERAL_MODELS: Partial<Record<TuiAgent, string>> = {
  claude: 'haiku',
  codex: 'gpt-5.4-mini',
  pi: 'default',
  omp: 'default'
}

export function briefModels(
  installed: readonly string[],
  settings: Partial<BriefSettings>
): BriefModel[] {
  const source = normalizeSourceControlAiSettings(
    settings.sourceControlAi,
    settings.commitMessageAi
  )
  const models = listCommitMessageAgentIds().flatMap((agentId) => {
    if (
      !installed.includes(agentId) ||
      settings.disabledTuiAgents?.includes(agentId) ||
      isNamingOnlyTextAgent(agentId)
    ) {
      return []
    }
    const spec = getCommitMessageAgentCapability(agentId)
    if (!spec) {
      return []
    }
    const catalog = getTextGenerationModels(
      spec.models,
      source,
      settings.commitMessageAi,
      LOCAL_COMMIT_MESSAGE_HOST_KEY,
      agentId
    )
    const preferred = EPHEMERAL_MODELS[agentId] ?? spec.defaultModelId
    return catalog
      .filter(({ id }) => /^[a-z0-9][a-z0-9_.:/@+-]{0,255}$/i.test(id))
      .map((model): BriefModel => ({
        id: `${agentId}:${model.id}`,
        agentId,
        model: model.id,
        label: `${spec.label} · ${model.label}`,
        isDefault: false,
        leavesCliHistory:
          !EPHEMERAL_MODELS[agentId] || Boolean(settings.agentCmdOverrides?.[agentId]?.trim()),
        thinkingLevel: model.thinkingLevels?.some((level) => level.id === 'low') ? 'low' : undefined
      }))
      .sort((a, b) => Number(b.model === preferred) - Number(a.model === preferred))
  })
  const clean = models.filter((model) => !model.leavesCliHistory)
  const preferred = clean.find((model) => model.agentId === settings.defaultTuiAgent) ?? clean[0]
  if (preferred) {
    preferred.isDefault = true
  }
  return models
}

export async function listBriefModels(settings: BriefSettings): Promise<BriefModel[]> {
  return briefModels(
    await detectInstalledAgentsWithShellPathHydration(undefined, settings),
    settings
  )
}

export function selectBriefModel(
  models: readonly BriefModel[],
  { agentId, model }: Pick<ChatMarginGenerateBriefRequest, 'agentId' | 'model'>
): BriefModel | undefined {
  const available = models.filter((candidate) =>
    agentId ? candidate.agentId === agentId : !candidate.leavesCliHistory
  )
  return model
    ? available.find((candidate) => candidate.model === model)
    : (available.find((candidate) => candidate.isDefault) ?? available[0])
}
