import {
  BrowserWindow,
  type IpcMainInvokeEvent,
  type UtilityProcess,
  type WebContents,
  type WebFrameMain
} from 'electron'
import { pathToFileURL } from 'node:url'
import { agentTokenUsageDailySchema } from '../../shared/telemetry/schemas/telemetry-agent-token-usage-schema'
import { claudeProfileTranscriptDirs } from '../claude-usage/transcript-file-discovery'
import { managedOpenCodeAccountDataDirs } from '../opencode/accounts/opencode-managed-account-data-dirs'
import { ORCAD_SHUTDOWN_DEADLINE_MS } from '../orcad/host-lifecycle/managed-stop/orcad-stop-deadlines'
import { readUsageWorktreeCatalog } from '../usage/worktree-attribution/usage-worktree-metadata'
import { isTelemetryEnabled } from '../telemetry/client'
import { captureAgentTokenUsageDaily } from '../telemetry/agent-token-usage-capture'
import type { UsageWorktreeSource } from '../usage/worktree-attribution/usage-worktree-metadata'
import { desktopRendererHtmlPath } from '../window/desktop-bundle-paths'
import { isAuthorizedCustomFrontendDocument } from '../window/custom-frontend/frontend-document-state'
import { isRendererDocumentNavigation } from '../window/security/renderer-document-navigation'
import {
  DESKTOP_SECRETS_SEAL_METHOD,
  DESKTOP_SECRETS_STATUS_METHOD,
  DESKTOP_SECRETS_UNSEAL_METHOD
} from '../../shared/backend/desktop-secrets-contract'
import {
  BACKEND_RUNTIME_CORE_IPC_HOST_METHOD,
  BACKEND_RUNTIME_STREAM_EVENT_METHOD
} from '../../shared/backend/backend-runtime-contract'
import { createDesktopSecretsHost, type DesktopSecretsHost } from '../host/desktop-secrets-host'
import type {
  BackendConnectionPurpose,
  BackendDocumentRole,
  BackendStartupProgressMessage
} from '../../shared/backend/backend-service-contract'

/** The trusted renderer page this document is, or null when it may not hold a backend port. */
export function backendDocumentRole(contents: WebContents): BackendDocumentRole | null {
  if (
    contents.isDestroyed() ||
    contents.getType() !== 'window' ||
    !BrowserWindow.fromWebContents(contents)
  ) {
    return null
  }
  const url = contents.getURL()
  if (isAuthorizedCustomFrontendDocument(contents, url)) {
    return 'main'
  }
  const roots = process.env.ELECTRON_RENDERER_URL
    ? [process.env.ELECTRON_RENDERER_URL]
    : ['index.html', 'space.html', 'popout.html'].map(
        (name) => pathToFileURL(desktopRendererHtmlPath(name)).href
      )
  if (!roots.some((root) => isRendererDocumentNavigation(root, url))) {
    return null
  }
  const page = new URL(url).pathname.split('/').at(-1)
  return page === 'space.html' ? 'space' : page === 'popout.html' ? 'popout' : 'main'
}

export function listBackendWindows(trustedOnly: boolean): WebContents[] {
  if (typeof BrowserWindow.getAllWindows !== 'function') {
    return []
  }
  return BrowserWindow.getAllWindows()
    .map((win) => (win.isDestroyed() ? null : win.webContents))
    .filter(
      (c): c is WebContents =>
        c !== null && !c.isDestroyed() && (!trustedOnly || backendDocumentRole(c) !== null)
    )
}

export function createBackendDesktopCapabilities(
  store: UsageWorktreeSource | null,
  secretsHost: DesktopSecretsHost = createDesktopSecretsHost(),
  onRuntimeControl?: (method: string, params: unknown) => Promise<unknown>
): (method: string, params: unknown) => Promise<unknown> {
  return async (method, params) => {
    if (
      (method === BACKEND_RUNTIME_STREAM_EVENT_METHOD ||
        method === BACKEND_RUNTIME_CORE_IPC_HOST_METHOD) &&
      onRuntimeControl
    ) {
      return onRuntimeControl(method, params)
    }
    if (method === 'usage.catalog') {
      if (!store) {
        throw new Error('Usage catalog is owned by the backend runtime.')
      }
      return readUsageWorktreeCatalog(store)
    }
    if (method === 'usage.claudeProfileDirs') {
      return claudeProfileTranscriptDirs()
    }
    if (method === 'usage.openCodeAccountDataDirs') {
      return managedOpenCodeAccountDataDirs()
    }
    if (method === 'usage.telemetry.enabled') {
      return isTelemetryEnabled()
    }
    if (method === 'usage.telemetry.captureDaily') {
      return captureAgentTokenUsageDaily(agentTokenUsageDailySchema.parse(params))
    }
    if (method === DESKTOP_SECRETS_STATUS_METHOD) {
      return secretsHost.status()
    }
    if (method === DESKTOP_SECRETS_SEAL_METHOD) {
      return secretsHost.seal(params)
    }
    if (method === DESKTOP_SECRETS_UNSEAL_METHOD) {
      return secretsHost.unseal(params)
    }
    throw new Error('This desktop capability is not supported.')
  }
}

/** Validates a renderer's port request; only a trusted page's main frame may hold a backend port. */
export function admitBackendPortRequest(
  event: Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>,
  token: unknown,
  purpose: unknown
): {
  sender: WebContents
  senderFrame: WebFrameMain
  role: BackendDocumentRole
  token: string
  purpose: BackendConnectionPurpose
} {
  if (
    typeof token !== 'string' ||
    !/^[0-9a-f-]{36}$/i.test(token) ||
    (purpose !== 'demand' && purpose !== 'recovery')
  ) {
    throw new Error('Invalid backend connection request.')
  }
  const { sender, senderFrame } = event
  const role =
    senderFrame &&
    senderFrame === sender.mainFrame &&
    (!/^orca-ui:/i.test(sender.getURL()) ||
      isAuthorizedCustomFrontendDocument(sender, senderFrame.url)) &&
    backendDocumentRole(sender)
  if (!senderFrame || !role) {
    throw new Error('This document cannot connect to Orca.')
  }
  return { sender, senderFrame, role, token, purpose }
}

export const BACKEND_IDLE_STOP_MS = 2 * 60_000

export class BackendIdleStop {
  private timer: ReturnType<typeof setTimeout> | undefined
  // A timeout leaves the child fenced until its exit arrives.
  private drain?: Promise<void>

  constructor(
    private readonly isUnused: () => boolean,
    private readonly stop: () => Promise<void>
  ) {}

  get pending(): Promise<void> | undefined {
    return this.drain
  }

  schedule(): void {
    if (this.drain || !this.isUnused()) {
      return
    }
    this.clear()
    this.timer = setTimeout(() => {
      this.timer = undefined
      if (!this.isUnused()) {
        return
      }
      const drain: Promise<void> = Promise.resolve().then(() =>
        this.drain === drain ? this.stop() : undefined
      )
      this.drain = drain
      void drain.catch((error: unknown) => console.warn('[backend] Idle shutdown failed.', error))
    }, BACKEND_IDLE_STOP_MS)
    this.timer.unref?.()
  }

  clear(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
  }

  finishDrain(): boolean {
    const retired = this.drain !== undefined
    this.drain = undefined
    return retired
  }

  async waitForDocument(event: IpcMainInvokeEvent, token: unknown): Promise<void> {
    const { senderFrame: frame } = admitBackendPortRequest(event, token, 'demand')
    const frameToken = frame.frameToken
    await this.drain
    if (frame !== event.senderFrame || frameToken !== frame.frameToken) {
      throw new Error('The document was replaced before Orca connected.')
    }
  }
}

/** Cleanly closes the control RPC channel and kills the backend child if it does not exit in time. */
export async function stopBackendUtilityChild(
  backend: { child: UtilityProcess; control: { close(): void }; exited: Promise<void> } | null,
  isCurrentChild: (child: UtilityProcess) => boolean,
  forceKillPid = forceKillBackendPid
): Promise<void> {
  if (!backend) {
    return
  }
  const { child, control, exited } = backend
  let deadline: ReturnType<typeof setTimeout> | undefined
  try {
    const timedOut = new Promise<never>((_resolve, reject) => {
      deadline = setTimeout(() => {
        deadline = setTimeout(
          () => reject(new Error('Orca backend exit could not be confirmed.')),
          1_000
        )
        if (isCurrentChild(child)) {
          try {
            child.kill()
          } catch {}
        }
        if (isCurrentChild(child) && child.pid !== undefined) {
          try {
            forceKillPid(child.pid)
          } catch {}
        }
      }, ORCAD_SHUTDOWN_DEADLINE_MS + 1_000)
    })
    try {
      control.close()
    } catch {
      // The deadline still applies if the control transport fails to close.
    }
    await Promise.race([exited, timedOut])
  } finally {
    clearTimeout(deadline)
  }
}

export function isBackendProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return !(error instanceof Error && 'code' in error && error.code === 'ESRCH')
  }
}

export function forceKillBackendPid(pid: number): void {
  if (process.platform !== 'win32') {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
}

export function terminateBackendChild(
  child: UtilityProcess,
  control: { close(): void } | null
): void {
  control?.close()
  try {
    child.kill()
  } catch {}
}

export type BackendChildMessage = {
  type?: string
  protocol?: number
  capabilities?: string[]
  incarnation?: string
  stage?: string
}

export function isBackendReadyMessage(
  message: BackendChildMessage,
  requiredCapabilities: readonly string[] = ['usage']
): message is BackendChildMessage & { incarnation: string } {
  return (
    message.type === 'ready' &&
    message.protocol === 1 &&
    requiredCapabilities.every((capability) =>
      Boolean(message.capabilities?.includes(capability))
    ) &&
    typeof message.incarnation === 'string'
  )
}

export function isBackendStartupProgressMessage(
  m: BackendChildMessage
): m is BackendStartupProgressMessage {
  return m.type === 'startup-progress' && Boolean(m.incarnation) && Boolean(m.stage)
}
