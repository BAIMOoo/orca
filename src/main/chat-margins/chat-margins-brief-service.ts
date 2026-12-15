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
  readLocalBriefTranscriptState,
  readLocalChatClearBoundary,
  transcriptMessage
} from './chat-margins-local-journal'
import {
  readRemoteBriefTranscriptState,
  readRemoteChatClearBoundary
} from './chat-margins-remote-history'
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
      const requestStartedAt = Date.now()
      const initialStoreClear = memos.getClearState(address)
      const host = parseRoutableExecutionHostId(executionHostId)
      const localState =
        executionHostId === 'local'
          ? await waitForPromiseWithSignal(readLocalBriefTranscriptState(sessionId, signal), signal)
          : null
      const remoteState =
        executionHostId !== 'local' && host?.kind === 'runtime'
          ? await readRemoteBriefTranscriptState(
              runtimeDirectory,
              host.environmentId,
              sessionId,
              signal
            )
          : null
      const transcript = localState ?? remoteState
      signal.throwIfAborted()
      const initialLiveBoundary = transcript?.boundary ?? null
      const startBoundary = initialLiveBoundary
        ? { clearAt: initialLiveBoundary.clearAt, clearBoundaryId: initialLiveBoundary.boundaryId }
        : {
            clearAt: initialStoreClear.clearAt,
            clearBoundaryId: initialStoreClear.clearBoundaryId
          }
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
      let clearedInFlight = false
      let remoteUnverified: 'timeout' | 'failed' | null = null
      let remoteAnchor: { sequence: number; epoch: string } | null = null
      if (executionHostId === 'local') {
        const latestLocal = await waitForPromiseWithSignal(
          readLocalChatClearBoundary(sessionId),
          signal
        )
        if (
          latestLocal?.boundaryId !== initialLiveBoundary?.boundaryId ||
          latestLocal?.clearAt !== initialLiveBoundary?.clearAt ||
          (latestLocal !== null && latestLocal.clearAt > requestStartedAt)
        ) {
          clearedInFlight = true
        }
      } else if (host?.kind === 'runtime') {
        const remoteRecheck = await readRemoteChatClearBoundary(
          runtimeDirectory,
          host.environmentId,
          sessionId,
          signal,
          remoteState
            ? {
                afterSequence: remoteState.tailSequence,
                expectedEpoch: remoteState.epoch
              }
            : undefined
        )
        if (!remoteRecheck.ok) {
          if (remoteRecheck.reset) {
            clearedInFlight = true
          } else {
            remoteUnverified = remoteRecheck.timedOut ? 'timeout' : 'failed'
          }
        } else if (
          (remoteState !== null && remoteRecheck.epoch !== remoteState.epoch) ||
          (remoteRecheck.boundary !== null &&
            (remoteRecheck.boundary.boundaryId !== startBoundary.clearBoundaryId ||
              remoteRecheck.boundary.clearAt !== startBoundary.clearAt))
        ) {
          clearedInFlight = true
        } else if (!remoteRecheck.verifiedComplete) {
          remoteUnverified = 'failed'
        } else {
          remoteAnchor = {
            sequence: remoteRecheck.tailSequence,
            epoch: remoteRecheck.epoch
          }
        }
      } else {
        remoteUnverified = 'failed'
      }
      signal.throwIfAborted()
      const latestStoreClear = memos.getClearState(address)
      if (
        (latestStoreClear.clearBoundaryId !== null &&
          latestStoreClear.clearBoundaryId !== startBoundary.clearBoundaryId) ||
        (latestStoreClear.clearAt !== null &&
          latestStoreClear.clearAt !== startBoundary.clearAt &&
          (startBoundary.clearAt === null || latestStoreClear.clearAt > startBoundary.clearAt))
      ) {
        clearedInFlight = true
      }
      if (clearedInFlight) {
        return failure('CANCELLED', 'The chat context was cleared during brief generation.')
      }
      if (!result.success) {
        return result.errorCode === 'timedOut'
          ? failure('TIMEOUT', 'Session brief generation timed out.')
          : result.canceled
            ? failure('CANCELLED', 'Session brief generation was cancelled.')
            : failure('GENERATION_FAILED', 'The selected agent could not generate a session brief.')
      }
      if (remoteUnverified !== null) {
        return remoteUnverified === 'timeout'
          ? failure(
              'TIMEOUT',
              'Timed out while verifying the paired session context before saving the brief.'
            )
          : failure(
              'GENERATION_FAILED',
              'Could not verify the paired session context before saving the brief.'
            )
      }
      const text = sanitizeSessionBrief(result.rawOutput)
      if (!text) {
        return failure('GENERATION_FAILED', 'The selected agent returned an empty session brief.')
      }
      const isPostClear = startBoundary.clearAt !== null || startBoundary.clearBoundaryId !== null
      const brief = {
        text,
        generatedAt: isPostClear
          ? Math.max(
              Date.now(),
              startBoundary.clearAt ?? 0,
              (latestStoreClear.preClearBriefAt ?? 0) + 1
            )
          : Date.now(),
        agentId: selected.agentId,
        model: selected.model,
        sourceMessageCount: messages.length
      }
      const saveBoundary =
        isPostClear || remoteAnchor !== null
          ? {
              ...(isPostClear ? startBoundary : {}),
              ...(remoteAnchor
                ? {
                    briefAnchorSequence: remoteAnchor.sequence,
                    briefAnchorEpoch: remoteAnchor.epoch
                  }
                : {})
            }
          : null
      const memo = memos.save({ ...address, brief }, saveBoundary)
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
