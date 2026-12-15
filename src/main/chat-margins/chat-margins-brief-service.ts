import { mkdir } from 'node:fs/promises'
import type {
  ChatMarginGenerateBriefRequest,
  ChatMarginGenerateBriefResult
} from '../../shared/chat-margins'
import { waitForPromiseWithSignal } from '../../shared/concurrency/abort-signal-reason'
import { buildAgentSessionHandoffContext } from '../../shared/native-chat/transcript/agent-session-handoff-context'
import { parseRoutableExecutionHostId } from '../../shared/execution-host/execution-host'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import { mergeCommandEnvironment } from '../../shared/shell/launch/command-environment'
import { runGenerationRequest } from '../text-generation/agent-generation-request'
import {
  prepareBackgroundTextTaskAgentEnv,
  type CommitMessageAgentEnvironmentResolvers
} from '../text-generation/execution/commit-message-agent-environment'
import { spawnSourceControlAgent } from '../text-generation/execution/source-control-agent-launch'
import { cancelLocalGeneration } from '../text-generation/execution/source-control-generation-lanes'
import { SOURCE_CONTROL_GENERATION_TIMEOUT_MS } from '../text-generation/execution/source-control-generation-limits'
import { listBriefModels, selectBriefModel } from './chat-margins-brief-models'
import { buildBriefPrompt, sanitizeSessionBrief } from './chat-margins-brief-prompt'
import {
  readLocalBriefTranscript,
  readLocalChatClearAt,
  transcriptMessage
} from './chat-margins-local-journal'
import { readRemoteBriefTranscript } from './chat-margins-remote-history'
import type { ChatMarginsMemoStore } from './chat-margins-memo-store'
import { addressOf, generateBriefRequest } from './chat-margins-validation'

const OPERATION = 'chat-margin-brief'

type Failure = Extract<ChatMarginGenerateBriefResult, { ok: false }>
const failure = (errorCode: Failure['errorCode'], message: string): Failure => ({
  ok: false,
  errorCode,
  message
})

function fallbackMessages(transcript: ChatMarginGenerateBriefRequest['fallbackTranscript'] = []) {
  const start =
    transcript.findLastIndex(({ role, text }) => role === 'user' && text.trim() === '/clear') + 1
  const tail = Math.max(start, transcript.length - 150)
  const first = transcript.findIndex(
    ({ role, text }, index) => index >= start && role === 'user' && Boolean(text.trim())
  )
  const rows = transcript.slice(tail)
  if (first >= start && first < tail) {
    rows.unshift(transcript[first]!)
  }
  return rows.flatMap(
    ({ role, text }, index) => transcriptMessage(String(index), role, text, null) ?? []
  )
}

export class ChatMarginsBriefService {
  private readonly active = new Map<string, AbortController>()

  constructor(
    private readonly deps: {
      cwd: string
      runtimeDirectory: string
      settings: () => GlobalSettings
      memos: ChatMarginsMemoStore
      agentEnv?: CommitMessageAgentEnvironmentResolvers
    }
  ) {}

  cancel(storageKey: string): void {
    this.active.get(storageKey)?.abort()
    cancelLocalGeneration(OPERATION, this.deps.cwd, storageKey)
  }

  close(): void {
    for (const storageKey of this.active.keys()) {
      this.cancel(storageKey)
    }
  }

  async generate(raw: ChatMarginGenerateBriefRequest): Promise<ChatMarginGenerateBriefResult> {
    const input = generateBriefRequest.parse(raw)
    const address = addressOf(input)
    const { storageKey, executionHostId, sessionId } = address
    const { cwd, runtimeDirectory, settings, memos } = this.deps
    this.cancel(storageKey)
    const request = new AbortController()
    this.active.set(storageKey, request)
    const timeout = AbortSignal.timeout(SOURCE_CONTROL_GENERATION_TIMEOUT_MS)
    const signal = AbortSignal.any([request.signal, timeout])
    const onTimeout = () => {
      if (this.active.get(storageKey) === request) {
        cancelLocalGeneration(OPERATION, cwd, storageKey)
      }
    }
    timeout.addEventListener('abort', onTimeout, { once: true })
    const interrupted = () => {
      if (request.signal.aborted) {
        return failure('CANCELLED', 'Session brief generation was cancelled.')
      }
      return timeout.aborted ? failure('TIMEOUT', 'Session brief generation timed out.') : null
    }

    try {
      const host = parseRoutableExecutionHostId(executionHostId)
      const transcript =
        executionHostId === 'local'
          ? await waitForPromiseWithSignal(readLocalBriefTranscript(sessionId, signal), signal)
          : host?.kind === 'runtime'
            ? await readRemoteBriefTranscript(
                runtimeDirectory,
                host.environmentId,
                sessionId,
                signal
              )
            : null
      signal.throwIfAborted()
      const messages = transcript?.messages ?? fallbackMessages(input.fallbackTranscript)
      const context = buildAgentSessionHandoffContext(messages)
      if (!context) {
        return failure('EMPTY_TRANSCRIPT', 'This chat has no messages to summarize.')
      }

      const currentSettings = settings()
      const models = await waitForPromiseWithSignal(listBriefModels(currentSettings), signal)
      const selected = selectBriefModel(models, input)
      if (!selected) {
        return failure('NO_AVAILABLE_MODEL', 'No eligible model is available for session briefs.')
      }
      const env = await waitForPromiseWithSignal(
        prepareBackgroundTextTaskAgentEnv(selected.agentId, this.deps.agentEnv),
        signal
      )
      if (!env.ok) {
        return failure(
          'GENERATION_FAILED',
          'The selected agent could not prepare its local account.'
        )
      }
      await mkdir(cwd, { recursive: true, mode: 0o700 })
      signal.throwIfAborted()
      const agentEnv = mergeCommandEnvironment(
        env.env,
        selected.agentId === 'antigravity' ? { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' } : undefined,
        process.platform
      )
      const result = await runGenerationRequest({
        operation: OPERATION,
        prompt: buildBriefPrompt(context, input.language),
        params: {
          agentId: selected.agentId,
          model: selected.model,
          thinkingLevel: selected.thinkingLevel,
          agentCommandOverride: currentSettings.agentCmdOverrides?.[selected.agentId],
          ...(selected.agentId === 'claude' ? { agentArgs: '--no-session-persistence' } : {})
        },
        target: { kind: 'local', cwd, env: agentEnv, laneId: storageKey },
        spawnAgent: spawnSourceControlAgent,
        shouldExecute: () => !signal.aborted
      })
      signal.throwIfAborted()
      const clearAt = transcript?.clearAt ?? null
      if (
        executionHostId === 'local' &&
        (await waitForPromiseWithSignal(readLocalChatClearAt(sessionId), signal)) !== clearAt
      ) {
        return failure('CANCELLED', 'The chat context was cleared during brief generation.')
      }
      signal.throwIfAborted()
      if (!result.success) {
        return result.errorCode === 'timedOut'
          ? failure('TIMEOUT', 'Session brief generation timed out.')
          : result.canceled
            ? failure('CANCELLED', 'Session brief generation was cancelled.')
            : failure('GENERATION_FAILED', 'The selected agent could not generate a session brief.')
      }
      const text = sanitizeSessionBrief(result.rawOutput)
      if (!text) {
        return failure('GENERATION_FAILED', 'The selected agent returned an empty session brief.')
      }
      const brief = {
        text,
        generatedAt: Date.now(),
        agentId: selected.agentId,
        model: selected.model,
        sourceMessageCount: messages.length
      }
      const memo = memos.save({ ...address, brief }, clearAt)
      return { ok: true, brief, memo }
    } catch {
      return (
        interrupted() ??
        failure('GENERATION_FAILED', 'Could not generate and save the session brief.')
      )
    } finally {
      timeout.removeEventListener('abort', onTimeout)
      if (this.active.get(storageKey) === request) {
        this.active.delete(storageKey)
      }
    }
  }
}
