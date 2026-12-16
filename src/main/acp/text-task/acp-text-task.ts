import { conversationNameTaskPrompt } from '../../../shared/source-control/ai/generation/conversation-name-generation'
import { randomUUID } from 'node:crypto'
import { mkdtemp, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { waitForPromiseWithSignal } from '../../../shared/concurrency/abort-signal-reason'
import type { StructuredAgentSessionAdapter } from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import { ProviderAcquisitionStarts } from '../../provider-process/provider-acquisition-starts'
import { SOURCE_CONTROL_GENERATION_TIMEOUT_MS } from '../../text-generation/execution/source-control-generation-limits'
import { acpPrivateTempConnect } from '../launch/acp-private-temp'
import { resolveAcpTextTaskAskWrite } from '../launch/acp-launch-permission-modes'
import {
  acpTextTaskLaunch,
  closeAcpTextTaskConnection,
  enterAcpTextTaskGate,
  removeAcpTextTaskCwd,
  reportAcpTextTaskErrorSkip,
  reportAcpTextTaskSkipReason,
  type AcpTextTaskSkipReason,
  withAcpTextTaskDiagnostics
} from './acp-text-task-launch'
import { acpClientInfo } from '../launch/acp-client-info'
import {
  acpTextTaskCompletion,
  acpTextTaskArgs,
  acpTextTaskEnv,
  cleanupAcpTextTaskProtocol,
  cleanupGrokTextTaskSession,
  denyAcpTextTaskPermission,
  rejectAcpTextTaskWork,
  TASK_ENV_TO_DELETE
} from './acp-text-task-policy'
import type { AcpStructuredConnection } from '../process/acp-structured-connection'
import { isAcpToolWork } from '../session/acp-tool-free-run'
import type { AcpStructuredSessionAdapterDeps } from '../session/acp-structured-session-adapter-deps'
import { grokTextTaskPreservesAccount, runGrokTextTask } from '../../grok/grok-text-task'
import { recordStructuredChatNamingStage } from '../../native-chat/conversation-naming/structured-chat-naming-telemetry'

type TextInput = Parameters<NonNullable<StructuredAgentSessionAdapter['generateText']>>[0] & {
  onSkip?: (reason: AcpTextTaskSkipReason) => void
}

const NAMING_CLIENT_INFO = { name: 'orca-chat-naming', version: '1' }

/** Disposable native tasks belong to the adapter so shutdown also owns uncertain closes. */
export class AcpTextTasks {
  private readonly children = new ProviderAcquisitionStarts<AcpStructuredConnection>()
  private readonly shutdown = new AbortController()
  private readonly pending = new Set<Promise<string | null>>()
  private readonly unproven = new Set<AcpStructuredConnection>()

  constructor(
    private readonly deps: Pick<
      AcpStructuredSessionAdapterDeps,
      'spec' | 'textTaskLaunch' | 'connect' | 'dataDirectory' | 'logger'
    >
  ) {}

  private safeLog = (msg?: string): AcpStructuredSessionAdapterDeps['logger'] =>
    this.deps.logger && {
      warn: (f, { scope }) => this.deps.logger?.warn(msg ?? f, { scope }),
      error: (f, { scope }) => this.deps.logger?.error(msg ?? f, { scope })
    }

  private async reapUnproven(): Promise<boolean> {
    for (const conn of this.unproven) {
      if (conn.exited || (await conn.close().catch(() => false), conn.exited)) {
        this.unproven.delete(conn)
      }
    }
    return this.unproven.size === 0
  }

  generate = async (input: TextInput): Promise<string | null> => {
    const run = async (): Promise<string | null> => {
      const gate = enterAcpTextTaskGate(this.deps.spec.launchGate, this.shutdown.signal)
      const root: { conn?: AcpStructuredConnection; defer?: boolean; exited: Promise<void> } = {
        exited: Promise.resolve()
      }
      const task = this.run(input, gate?.signal ?? this.shutdown.signal, root)
      this.pending.add(task)
      const finalized = task.finally(() => (this.pending.delete(task), gate?.leave()))
      // Only timeout/cancel settles unproven closes now; onExit completes deferred disposal.
      return input.shouldExecute
        ? finalized.finally(() => (root.defer && !root.conn?.exited ? undefined : root.exited))
        : finalized
    }
    return input.onSkip ? withAcpTextTaskDiagnostics(input.onSkip, run) : run()
  }

  async closeAll(): Promise<boolean> {
    this.shutdown.abort()
    await Promise.allSettled(this.pending)
    const ids = this.children.failedSessionIds()
    return (await Promise.all(ids.map((id) => this.children.stopFailed(id)))).every(Boolean)
  }

  private async run(
    input: TextInput,
    parent: AbortSignal,
    root: { conn?: AcpStructuredConnection; defer?: boolean; exited: Promise<void> }
  ): Promise<string | null> {
    const { spec } = this.deps
    const taskPrompt = conversationNameTaskPrompt(input.prompt)
    // Escape commands in the entire naming prompt, including the quoted request (d7326997751).
    const namingPrompt = spec.dialect.escapeContextCommands?.(taskPrompt) ?? taskPrompt
    const timeoutMs = SOURCE_CONTROL_GENERATION_TIMEOUT_MS
    const deadlineAt = Date.now() + timeoutMs
    const deadline = new AbortController()
    const timer = setTimeout(() => deadline.abort(new Error('Chat naming timed out')), timeoutMs)
    const signal = AbortSignal.any([parent, deadline.signal])
    const stale = Symbol('stale naming task')
    const checkCurrent = (): void => {
      signal.throwIfAborted()
      if (input.shouldExecute?.() === false) {
        throw stale
      }
    }
    let connection: AcpStructuredConnection | undefined
    let cwd: string | undefined
    let sessionId = ''
    let [completed, headless, starting, done, disposed] = [false, false, false, false, false]
    let [release, unsubscribe] = [(): void => {}, (): void => {}]
    const cleanLog = this.safeLog('ACP text task cleanup failed')
    const dispose = async (): Promise<void> => {
      if (starting || !done || disposed || (connection && !connection.exited)) {
        return
      }
      disposed = true
      release()
      await removeAcpTextTaskCwd(cwd, cleanLog)
    }
    try {
      signal.throwIfAborted()
      const invocation = this.deps.textTaskLaunch
      if (!invocation) {
        reportAcpTextTaskSkipReason('launch-command-missing')
        throw new Error('Native text task launch is unavailable')
      }
      checkCurrent()
      if (this.unproven.size && !(await waitForPromiseWithSignal(this.reapUnproven(), signal))) {
        reportAcpTextTaskSkipReason('launch-gate-rejected')
        return null
      }
      const target = await acpTextTaskLaunch(spec, input.accountHome, this.deps)
      if (!target) {
        return null
      }
      release = target.release
      const launch = await waitForPromiseWithSignal(
        target.prepare(invocation, () => signal.throwIfAborted()),
        signal
      )
      if (!launch) {
        return null
      }
      cwd = await mkdtemp(join(tmpdir(), 'orca-chat-name-'))
      cwd = spec.agent === 'grok' ? await realpath(cwd) : cwd
      checkCurrent()
      const failed = new AbortController()
      const taskSignal = AbortSignal.any([signal, failed.signal])
      const reject = (): never => rejectAcpTextTaskWork(failed)
      const promptId = randomUUID()
      const terminal = Promise.withResolvers<{ stopReason: string }>()
      const notification = (method: string, params: unknown): void => {
        const completion = acpTextTaskCompletion(spec.dialect, sessionId, promptId, method, params)
        if (completion) {
          terminal.resolve(completion)
        }
      }
      const taskLaunch = {
        ...launch,
        env: acpTextTaskEnv(spec.agent, launch.env),
        envToDelete: [...launch.envToDelete, ...TASK_ENV_TO_DELETE]
      }
      const spawn = (connect: typeof this.deps.connect): AcpStructuredConnection => {
        recordStructuredChatNamingStage(spec.agent, 'launchAdmitted')
        connection = connect(
          { ...taskLaunch, cwd, args: acpTextTaskArgs(launch.spec) },
          {
            clientInfo: acpClientInfo(launch.spec, NAMING_CLIENT_INFO),
            signIn: spec.signIn,
            onPermission: (request) =>
              spec.agent === 'antigravity' ? denyAcpTextTaskPermission(request) : reject(),
            onRequest: reject,
            onExtensionNotification: notification
          }
        )
        root.conn = connection
        root.exited = new Promise((resolve) => connection?.onExit(() => resolve()))
        this.children.retainFailed(promptId, connection)
        spec.launchGate?.retain(connection)
        connection.onExit(() => void dispose())
        return connection
      }
      const server = await waitForPromiseWithSignal(
        spec.privateTempDirectory
          ? acpPrivateTempConnect({ ...this.deps, logger: cleanLog }, checkCurrent).then(spawn)
          : Promise.resolve().then(() => (checkCurrent(), spawn(this.deps.connect))),
        signal
      )
      let output = ''
      unsubscribe = server.subscribe((event) => {
        const params = event.kind === 'known' ? event.notification : event.raw
        notification('session/update', params)
        if (params.sessionId !== sessionId) {
          return
        }
        if (isAcpToolWork(params.update)) {
          failed.abort(new Error('The naming agent attempted tool work'))
        }
        const update = event.kind === 'known' ? event.notification.update : null
        if (update?.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text') {
          if (output.length + update.content.text.length > 128_000) {
            failed.abort(new Error('Chat name output exceeded its limit'))
          } else {
            output += update.content.text
          }
        }
      })
      const initialized = await waitForPromiseWithSignal(server.initialize(), taskSignal)
      const authMethodId = spec.authMethod?.({
        advertised: initialized.authMethods?.map((method) => method.id) ?? [],
        env: launch.env,
        antigravityChatAuth: launch.antigravityChatAuth
      })
      if (spec.agent === 'grok' && grokTextTaskPreservesAccount(initialized, authMethodId)) {
        headless = true
        sessionId = promptId
        if (authMethodId) {
          await waitForPromiseWithSignal(server.authenticate(authMethodId), taskSignal)
        }
        checkCurrent()
        return await runGrokTextTask({
          launch: { ...taskLaunch, args: [] },
          cwd,
          prompt: namingPrompt,
          sessionId,
          signal: taskSignal,
          timeoutMs: Math.max(1, deadlineAt - Date.now())
        })
      }
      starting = true
      const askPermissionWrite = await waitForPromiseWithSignal(
        server
          .start({
            cwd,
            mcpServers: [],
            authMethodId,
            authMethodUnavailableMessage: spec.authMethodUnavailableMessage,
            ...(spec.agent === 'grok' ? { _meta: { yoloMode: false, autoMode: false } } : {})
          })
          .then((started) => {
            sessionId = started.sessionId
            return resolveAcpTextTaskAskWrite(spec, started.response.configOptions)
          })
          .finally(() => ((starting = false), void dispose())),
        taskSignal
      )
      if (askPermissionWrite) {
        const { configId, value } = askPermissionWrite
        await waitForPromiseWithSignal(server.setConfigOption(configId, value), taskSignal)
      }
      checkCurrent()
      const response = await waitForPromiseWithSignal(
        Promise.race([
          server.prompt([{ type: 'text', text: namingPrompt }], { promptId, requestId: promptId }),
          terminal.promise
        ]),
        taskSignal
      )
      taskSignal.throwIfAborted()
      if (['cancelled', 'error', 'rate_limit'].includes(response.stopReason)) {
        throw new Error('The naming agent did not complete its reply')
      }
      completed = true
      return output
    } catch (error) {
      if (error === stale) {
        root.defer = true
        reportAcpTextTaskSkipReason('stale-or-cancelled')
        return null
      }
      reportAcpTextTaskErrorSkip(error, deadline.signal, this.shutdown.signal, parent)
      throw error
    } finally {
      clearTimeout(timer)
      unsubscribe()
      root.defer ||= deadline.signal.aborted || parent.aborted || this.shutdown.signal.aborted
      deadline.abort()
      if (connection && sessionId) {
        const server = connection
        if (!completed && !headless) {
          const cancelLog = this.safeLog('ACP text task cancel failed')
          await cleanupAcpTextTaskProtocol(() => server.cancel(), cancelLog)
        }
        if (spec.agent === 'grok') {
          await cleanupGrokTextTaskSession(server, sessionId, cwd, cleanLog)
        }
      }
      await closeAcpTextTaskConnection(connection, this.safeLog())
      done = true
      await dispose()
      if (connection && !connection.exited) {
        const lingering = connection
        this.unproven.add(lingering)
        lingering.onExit(() => this.unproven.delete(lingering))
      }
    }
  }
}
