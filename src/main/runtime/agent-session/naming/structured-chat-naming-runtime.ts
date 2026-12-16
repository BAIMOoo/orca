import { normalizeSourceControlAiSettings } from '../../../../shared/source-control/ai/settings/source-control-ai-settings'
import { resolveSourceControlActionRecipe } from '../../../../shared/source-control/ai/source-control-ai-operation-policy'
import { normalizeSourceControlActionRecipe } from '../../../../shared/source-control/ai/recipes/source-control-ai-actions'
import {
  renderConversationNamePrompt,
  sanitizeGeneratedConversationName
} from '../../../../shared/source-control/ai/generation/conversation-name-generation'
import { chatNamingAgentTarget } from './structured-chat-naming-agent-launch'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import type { AgentLaunchProfileSettings } from '../../../../shared/agent-launch/choices/tui-agent-launch-defaults'
import { chatNamingFailure } from '../../../../shared/text-generation/chat-naming-failure-copy'
import {
  isNativeLocalLocation,
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { CommitMessageAgentEnvironmentResolvers } from '../../../text-generation/execution/commit-message-agent-environment'
import type { StructuredChatNamingDeps } from '../../../native-chat/conversation-naming/structured-chat-naming-types'
import type { StructuredAgentSessionLogger } from '../../../native-chat/agent-session-wire/host/structured-agent-session-logger'
import { getStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { LOCAL_COMMIT_MESSAGE_HOST_KEY } from '../../../../shared/source-control/ai/generation/commit-message-host-key'
import type { resolveCommitMessageSettings as resolveTextGenerationParams } from '../../../text-generation/commit-message-text-generation'
import { resolveGenerationTarget } from '../../../agent-hooks/first-work/first-work-generation-target'
import type { Bot } from '../../../../shared/bot-types'
import { botHomeOfSession } from '../../../../shared/bots/bot-home-of'
import { botOfHomeWorkspace } from '../../../../shared/bots/bot-homes'
import { createChatOrcaSessionIdResolver } from '../../orchestration/addressing/session-lineage/canonical-orca-session-id'
import { recordStructuredChatNamingStage } from '../../../native-chat/conversation-naming/structured-chat-naming-telemetry'
import { isHistoryKeepingChatAgent } from '../../../native-chat/conversation-naming/structured-chat-manual-naming-diagnostics'
import {
  withAcpTextTaskDiagnostics,
  type AcpTextTaskSkipReason
} from '../../../acp/text-task/acp-text-task-launch'
import {
  handleNativeNamingError,
  handleNativeNamingPrecheckFailure,
  handleRecipeCliFailure,
  handleRecipeSettingsFailure
} from '../../../native-chat/conversation-naming/structured-chat-naming-runtime-diagnostics'
import type { ManualConversationNameSkipReason } from '../../../../shared/agent-session/conversation-naming/manual-conversation-name-outcome'

type StructuredChatNamingRuntime = {
  resolveWorkspace: (
    workspaceId: string
  ) => Promise<{ path: string; executionHostId: ExecutionHostId }>
  resolveNamingEnvironment: (agent: string) => Promise<Record<string, string>>
  getAgentEnvResolvers: () => CommitMessageAgentEnvironmentResolvers | undefined
  workerTaskTitle: StructuredChatNamingDeps['workerTaskTitle']
  isWorkerChat?: StructuredChatNamingDeps['isWorkerChat']
  retitleOpenTab: StructuredChatNamingDeps['onNamed']
}

export function structuredChatNamingDeps(
  getStore: () => {
    getBots?: () => readonly Bot[]
    getSettings: () => Parameters<typeof resolveTextGenerationParams>[0] &
      AgentLaunchProfileSettings &
      ReturnType<StructuredChatNamingDeps['getSettings']> &
      Pick<GlobalSettings, 'antigravityChatNaming'>
  },
  runtime: StructuredChatNamingRuntime,
  logger: StructuredAgentSessionLogger
): StructuredChatNamingDeps {
  return {
    getStore: () => getStructuredAgentSessionHost()?.deps.store ?? null,
    getSettings: () => getStore().getSettings(),
    readFirstPrompt: async (sessionId, hostStartedAt) => {
      const host = getStructuredAgentSessionHost()
      return host ? host.namingPrompt.fresh(sessionId, hostStartedAt) : { kind: 'ineligible' }
    },
    automaticSessionOwner: (sessionId) =>
      getStructuredAgentSessionHost()?.namingPrompt.owner(sessionId),
    readJournalFirstPrompt: async (sessionId) => {
      const host = getStructuredAgentSessionHost()
      return host ? host.namingPrompt(sessionId) : ''
    },
    workerTaskTitle: runtime.workerTaskTitle,
    isWorkerChat: runtime.isWorkerChat,
    isBotHomeChat: (record) => {
      // Match the person's Home and its /clear lineage (4612a2491ab).
      const bot = botOfHomeWorkspace(getStore().getBots?.() ?? [], record.location.workspaceId)
      if (!bot) {
        return false
      }
      return botHomeOfSession(bot, record.sessionId, createChatOrcaSessionIdResolver()) !== null
    },
    generate: async (record, firstPrompt, shouldExecute, observe) => {
      const rejectLaunch = (reason?: ManualConversationNameSkipReason) => {
        if (reason) {
          observe?.onSkip?.(reason)
        }
        recordStructuredChatNamingStage(record.provider, 'launchRejected')
        return null
      }
      // Unsupported execution contexts keep the seed regardless of native naming settings.
      if (!isNativeLocalLocation(record.location)) {
        observe?.onRoute?.('none')
        return rejectLaunch('remote-or-wsl-host')
      }
      const workspace = await runtime.resolveWorkspace(record.location.workspaceId)
      if (workspace.executionHostId !== LOCAL_EXECUTION_HOST_ID) {
        observe?.onRoute?.('none')
        return rejectLaunch('remote-or-wsl-host')
      }
      const current = getStore().getSettings()
      const source = normalizeSourceControlAiSettings(
        current.sourceControlAi,
        current.commitMessageAi
      )
      const recipe = resolveSourceControlActionRecipe({
        settings: current,
        actionId: 'conversationName'
      })
      const useChatAgent = !recipe.agentId && !recipe.agentArgs?.trim()
      const log = { scope: 'conversation-name', sessionId: record.sessionId }
      if (useChatAgent && isHistoryKeepingChatAgent(record.provider)) {
        observe?.onRoute?.('none')
        return rejectLaunch('unsupported-agent')
      }
      // agy names a chat by sending Orca's prompt on the chat's sign-in, so only once opted in.
      const agyNamingAllowed = (): boolean =>
        getStore().getSettings().antigravityChatNaming === true
      if (useChatAgent && record.provider === 'antigravity' && !agyNamingAllowed()) {
        observe?.onRoute?.('none')
        return rejectLaunch('opt-in-disabled')
      }
      const manual = observe !== undefined
      if (useChatAgent && (record.provider === 'grok' || record.provider === 'antigravity')) {
        const generateText = getStructuredAgentSessionHost()?.deps.adapter.generateText
        const failure = chatNamingFailure(
          record.provider === 'grok' ? 'grokFailed' : 'antigravityFailed'
        )
        if (!generateText || !recipe.commandInputTemplate?.trim()) {
          return handleNativeNamingPrecheckFailure({
            hasGenerateText: Boolean(generateText),
            failure,
            observe,
            rejectLaunch,
            logger,
            log
          })
        }
        observe?.onRoute?.('native-acp')
        let acpSkipReason: AcpTextTaskSkipReason | undefined
        try {
          let launchCancelled = false
          const runNative = () =>
            generateText({
              agent: record.provider,
              accountHome: record.accountHome,
              prompt: renderConversationNamePrompt({ firstPrompt }, recipe),
              shouldExecute: () => {
                launchCancelled ||=
                  (record.provider === 'antigravity' && !agyNamingAllowed()) ||
                  shouldExecute?.() === false
                return !launchCancelled
              }
            })
          const output = await (manual
            ? withAcpTextTaskDiagnostics((reason) => {
                acpSkipReason = reason
              }, runNative)
            : runNative())
          if (output === null) {
            if (launchCancelled || shouldExecute?.() === false) {
              observe?.onSkip?.(
                record.provider === 'antigravity' && !agyNamingAllowed()
                  ? 'opt-in-disabled'
                  : (acpSkipReason ?? 'stale-or-cancelled')
              )
              recordStructuredChatNamingStage(record.provider, 'cancelled')
              return null
            }
            return rejectLaunch(acpSkipReason ?? 'route-unavailable')
          }
          const name = sanitizeGeneratedConversationName(output)
          if (name) {
            recordStructuredChatNamingStage(record.provider, 'generated')
            return { name }
          }
          recordStructuredChatNamingStage(record.provider, 'emptyOrSanitized')
          if (manual) {
            observe.onFailureReason?.('empty-or-sanitized')
            logger.warn('Native chat naming failed', { ...log, reason: 'empty-or-sanitized' })
            return failure
          }
          logger.warn('Native chat naming failed', {
            ...log,
            error: new Error('The naming agent returned an empty title')
          })
          return failure
        } catch (error) {
          return handleNativeNamingError({
            provider: record.provider,
            error,
            acpSkipReason,
            failure,
            observe,
            rejectLaunch,
            logger,
            log
          })
        }
      }
      const {
        generateConversationNameFromContext,
        resolveCommitMessageSettings: resolveTextGenerationParams
      } = await import('../../../text-generation/commit-message-text-generation')
      const settings = resolveTextGenerationParams(
        useChatAgent
          ? {
              ...current,
              sourceControlAi: {
                ...source,
                actions: {
                  ...source.actions,
                  conversationName: normalizeSourceControlActionRecipe({
                    ...recipe,
                    agentId: record.provider
                  })
                }
              }
            }
          : current,
        LOCAL_COMMIT_MESSAGE_HOST_KEY,
        'conversationName',
        null
      )
      if (!settings.ok) {
        return handleRecipeSettingsFailure({
          provider: record.provider,
          settings,
          observe,
          rejectLaunch,
          logger,
          log
        })
      }
      const target = useChatAgent
        ? await chatNamingAgentTarget(
            record,
            workspace.path,
            runtime.resolveNamingEnvironment,
            current
          )
        : await resolveGenerationTarget(workspace.path, settings.params.agentId, runtime)
      if (!target) {
        if (manual) {
          observe.onRoute?.('none')
          return rejectLaunch('route-unavailable')
        }
        recordStructuredChatNamingStage(record.provider, 'launchRejected')
        const failure = chatNamingFailure('noAgentAvailable')
        logger.warn(failure.error, log)
        return failure
      }
      observe?.onRoute?.('recipe-cli')
      recordStructuredChatNamingStage(record.provider, 'launchAdmitted')
      const result = await generateConversationNameFromContext(
        { firstPrompt },
        settings.params,
        target,
        shouldExecute
      )
      if (result.success) {
        recordStructuredChatNamingStage(record.provider, 'generated')
        return { name: result.name }
      }
      return handleRecipeCliFailure({
        provider: record.provider,
        result,
        observe,
        rejectLaunch,
        logger,
        log
      })
    },
    onNamed: (workspaceId, sessionId) => {
      try {
        // Lists that show the chat without its tab, a closed one too, learn the name from the feed.
        getStructuredAgentSessionHost()?.publishConversationName(sessionId)
      } catch (error) {
        logger.warn('Chat name publication failed', {
          scope: 'conversation-name',
          sessionId,
          error
        })
      }
      runtime.retitleOpenTab(workspaceId, sessionId)
    },
    logger
  }
}
