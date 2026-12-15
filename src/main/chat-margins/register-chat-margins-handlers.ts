import { app, BrowserWindow, ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { ChatMarginMemoUpdated } from '../../shared/chat-margins'
import { parseRoutableExecutionHostId } from '../../shared/execution-host/execution-host'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { CommitMessageAgentEnvironmentResolvers } from '../text-generation/execution/commit-message-agent-environment'
import { desktopRendererHtmlPath } from '../window/desktop-bundle-paths'

const MEMO_UPDATED = 'chatMargins:memoUpdated'

function rendererIsChatWindow(sender: WebContents): boolean {
  if (sender.isDestroyed() || sender.getType() !== 'window') {
    return false
  }
  try {
    const url = new URL(sender.getURL())
    const dev = !app.isPackaged && process.env.ELECTRON_RENDERER_URL
    return dev
      ? url.origin === new URL(dev).origin
      : ['index.html', 'space.html'].some(
          (file) =>
            url.protocol === 'file:' &&
            url.pathname === pathToFileURL(desktopRendererHtmlPath(file)).pathname
        )
  } catch {
    return false
  }
}

function broadcastMemo(event: ChatMarginMemoUpdated): void {
  for (const { webContents } of BrowserWindow.getAllWindows()) {
    if (rendererIsChatWindow(webContents)) {
      webContents.send(MEMO_UPDATED, event)
    }
  }
}

export function registerChatMarginsHandlers(
  settings: () => GlobalSettings,
  runtime: Pick<OrcaRuntimeService, 'openAgentSessionRecordStore'>,
  agentEnv?: CommitMessageAgentEnvironmentResolvers
): void {
  let loaded: ReturnType<typeof load> | undefined
  const ready = (event: IpcMainInvokeEvent) => {
    if (!rendererIsChatWindow(event.sender) || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('Chat margins require an Orca desktop window')
    }
    return (loaded ??= load())
  }
  async function load() {
    const [
      validation,
      { ChatMarginsMemoStore },
      journal,
      remoteHistory,
      { ChatMarginsBriefService },
      models
    ] = await Promise.all([
      import('./chat-margins-validation'),
      import('./chat-margins-memo-store'),
      import('./chat-margins-local-journal'),
      import('./chat-margins-remote-history'),
      import('./chat-margins-brief-service'),
      import('./chat-margins-brief-models')
    ])
    const profileDirectory = getProfileUserDataPath()
    const runtimeDirectory = app.getPath('userData')
    const memos = new ChatMarginsMemoStore(
      join(profileDirectory, 'chat-margins.sqlite'),
      broadcastMemo
    )
    const briefs = new ChatMarginsBriefService({
      runtimeDirectory,
      cwd: join(profileDirectory, 'chat-margins'),
      settings,
      memos,
      agentEnv
    })
    app.once('will-quit', () => {
      briefs.close()
      memos.close()
    })
    return { validation, memos, briefs, models, journal, remoteHistory, runtimeDirectory }
  }

  ipcMain.handle('chatMargins:getMemo', async (event, raw: unknown) => {
    const { validation, memos, journal, remoteHistory, runtimeDirectory } = await ready(event)
    const input = validation.getMemoRequest.parse(raw)
    const address = validation.addressOf(input)
    if (address.executionHostId !== 'local') {
      const host = parseRoutableExecutionHostId(address.executionHostId)
      const clearState = memos.getClearState(address)
      const remoteCheck =
        host?.kind === 'runtime'
          ? await remoteHistory.readRemoteChatClearBoundary(
              runtimeDirectory,
              host.environmentId,
              input.sessionId,
              undefined,
              { maxPages: clearState.hasBrief ? 6 : 1 }
            )
          : null
      return memos.get(input, {
        clearAt: remoteCheck?.ok ? (remoteCheck.boundary?.clearAt ?? null) : null,
        clearBoundaryId: remoteCheck?.ok ? (remoteCheck.boundary?.boundaryId ?? null) : null
      })
    }
    const predecessor =
      input.clearedFromSessionId ??
      (await runtime
        .openAgentSessionRecordStore()
        .then((records) => records.latestClearedFrom(input.sessionId))
        .catch(() => null))
    const boundary = await journal.readLocalChatClearBoundary(input.sessionId)
    return memos.get(input, {
      predecessor,
      clearAt: boundary?.clearAt ?? null,
      clearBoundaryId: boundary?.boundaryId ?? null
    })
  })
  ipcMain.handle('chatMargins:saveMemo', async (event, raw: unknown) => {
    const { validation, memos, journal, remoteHistory, runtimeDirectory } = await ready(event)
    const input = validation.saveMemoRequest.parse(raw)
    const address = validation.addressOf(input)
    if (address.executionHostId === 'local') {
      const boundary = await journal.readLocalChatClearBoundary(input.sessionId)
      return {
        memo: memos.save(
          input,
          boundary ? { clearAt: boundary.clearAt, clearBoundaryId: boundary.boundaryId } : null
        )
      }
    }
    const host = parseRoutableExecutionHostId(address.executionHostId)
    const remoteCheck =
      host?.kind === 'runtime'
        ? await remoteHistory.readRemoteChatClearBoundary(
            runtimeDirectory,
            host.environmentId,
            input.sessionId,
            undefined,
            { maxPages: 1, timeoutMs: 2_500 }
          )
        : null
    const boundary = remoteCheck?.ok ? remoteCheck.boundary : null
    return {
      memo: memos.save(
        input,
        boundary ? { clearAt: boundary.clearAt, clearBoundaryId: boundary.boundaryId } : null
      )
    }
  })
  ipcMain.handle('chatMargins:deleteMemo', async (event, raw: unknown) => {
    const { validation, memos, briefs } = await ready(event)
    const input = validation.memoAddress.parse(raw)
    briefs.cancel(validation.addressOf(input).storageKey)
    memos.delete(input)
  })
  ipcMain.handle('chatMargins:generateBrief', async (event, raw: unknown) => {
    const { validation, briefs } = await ready(event)
    return briefs.generate(validation.generateBriefRequest.parse(raw))
  })
  ipcMain.handle('chatMargins:listBriefModels', async (event) => {
    const { models } = await ready(event)
    return (await models.listBriefModels(settings())).map(
      ({ thinkingLevel: _effort, ...option }) => option
    )
  })
}
