// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiVaultListResult } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { replaceRuntimeEnvironmentRevisions } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import { openMinimalSidebarClosedSession } from './minimal-sidebar-closed-session-resume'
import {
  readMinimalSidebarPrefs,
  recordMinimalSidebarClosedSessions,
  resetMinimalSidebarPrefsForTest
} from './minimal-sidebar-prefs'
import type { MinimalSidebarClosedSession } from './minimal-sidebar-types'
import { deleteTerminalAiVaultRecord } from './minimal-sidebar-vault-history'
import { readWorkspaceOpenSessions } from './use-minimal-sidebar-workspace-sessions'

const {
  activateAndRevealWorkspaceSpy,
  activateAiVaultStructuredSessionSpy,
  launchAiVaultSessionInNewTabSpy,
  isWebRuntimeSessionActiveSpy
} = vi.hoisted(() => ({
  activateAndRevealWorkspaceSpy: vi.fn(() => true),
  activateAiVaultStructuredSessionSpy: vi.fn(async () => true),
  launchAiVaultSessionInNewTabSpy: vi.fn(),
  isWebRuntimeSessionActiveSpy: vi.fn(() => true)
}))

vi.mock('@/lib/workspace/activation/worktree-activation', () => ({
  activateAndRevealWorkspace: activateAndRevealWorkspaceSpy
}))
vi.mock('@/lib/agent-session/open/activate-ai-vault-structured-session', () => ({
  activateAiVaultStructuredSession: activateAiVaultStructuredSessionSpy
}))
vi.mock('@/lib/agent-session/resume/history/launch-ai-vault-session', () => ({
  launchAiVaultSessionInNewTab: launchAiVaultSessionInNewTabSpy
}))
vi.mock('@/runtime/web-session-tabs-sync/identity/web-runtime-session-environment', () => ({
  isWebRuntimeSessionActive: isWebRuntimeSessionActiveSpy
}))

function setWindowApi(api: Record<string, unknown>): void {
  Object.defineProperty(window, 'api', { configurable: true, value: api })
}

describe('minimal-sidebar Vault restore and deletion', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
    replaceRuntimeEnvironmentRevisions([{ id: 'mac', createdAt: 1, pairingRevision: 7 }])
  })

  afterEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
    replaceRuntimeEnvironmentRevisions([])
    Reflect.deleteProperty(window, 'api')
  })

  function makeClosedSession(
    sessionId: string,
    path: string,
    ts: number,
    extra: Partial<MinimalSidebarClosedSession> = {}
  ): MinimalSidebarClosedSession {
    return {
      sessionId,
      workspaceId: 'orca::main',
      hostId: 'local',
      projectKey: 'repo:local\u0000orca',
      projectName: 'orca',
      title: `Title ${sessionId}`,
      path,
      lastActivityAt: ts,
      closedAt: ts,
      ...extra
    }
  }
  it('B5 + N4: terminal delete uses providerSession.id, missing CLI resumeCommand queries Vault without falling into structured, and paired CLI restore activates target host & treats null tabId created outcome as success', async () => {
    // B5: readWorkspaceOpenSessions preserves providerSessionId separately from orcaSessionId.
    const rows = [
      {
        paneKey: 'term-cli:left',
        entry: {
          state: 'working',
          prompt: 'Fix',
          agentType: 'codex',
          orcaSessionId: 'orca-display-123',
          providerSession: { id: 'provider-real-999' },
          updatedAt: 500
        }
      },
      {
        paneKey: 'term-cli:right',
        entry: {
          state: 'waiting',
          prompt: 'Review',
          agentType: 'claude',
          orcaSessionId: 'other-session',
          updatedAt: 510
        }
      }
    ].map((row) => ({ ...row, tab: { id: 'term-cli', title: 'CLI', executionHostId: 'local' } }))
    const statusMap = Object.assign(new Map(rows.map((row) => [row.paneKey, row.entry])), {
      projection: { list: () => rows }
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal AppState fixture for readWorkspaceOpenSessions.
    const stateWithCli = {
      unifiedTabsByWorktree: {
        'wt-cli': [
          {
            id: 'ut-cli',
            entityId: 'term-cli',
            contentType: 'terminal',
            label: 'CLI',
            viewMode: 'chat'
          }
        ]
      },
      tabsByWorktree: { 'wt-cli': [{ id: 'term-cli', title: 'CLI' }] },
      agentStatusByPaneKey: statusMap,
      unreadAgentCompletionPanes: {},
      unreadTerminalTabs: {},
      manuallyUnreadTurnsByPaneKey: {},
      acknowledgedAgentsByPaneKey: {}
    } as unknown as Parameters<typeof readWorkspaceOpenSessions>[0]
    const snapshots = readWorkspaceOpenSessions(stateWithCli, 'wt-cli', 'local', 'New chat', 600)
    expect(
      snapshots.map((row) => [row.paneKey, row.sessionId, row.providerSessionId, row.status])
    ).toEqual([
      ['term-cli:left', 'orca-display-123', 'provider-real-999', 'working'],
      ['term-cli:right', 'other-session', undefined, 'needs_you']
    ])

    // B5: deleteTerminalAiVaultRecord matches Vault by providerSessionId even when orcaSessionId differs.
    const listSessionsSpy = vi.fn(() =>
      Promise.resolve({
        sessions: [
          {
            sessionId: 'provider-real-999',
            agent: 'codex',
            filePath: '/vault/codex-999.jsonl',
            resumeCommand: 'codex resume provider-real-999',
            cwd: '/work/orca'
          }
        ],
        issues: [],
        scannedAt: ''
      })
    )
    const deleteSessionSpy = vi.fn(() => Promise.resolve({ outcome: 'deleted' }))
    setWindowApi({
      aiVault: { listSessions: listSessionsSpy, deleteSession: deleteSessionSpy }
    })
    const deleted = await deleteTerminalAiVaultRecord({
      sessionId: 'orca-display-123',
      providerSessionId: 'provider-real-999',
      hostId: 'local',
      path: '/work/orca',
      agent: 'codex'
    })
    expect(deleted).toBe(true)
    expect(deleteSessionSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        agent: 'codex',
        sessionId: 'provider-real-999',
        filePath: '/vault/codex-999.jsonl'
      })
    )

    // B5 + N4: Just-closed paired CLI without resumeCommand queries Vault, binds runtime:mac host, and treats null tabId + status:'created' as success!
    const callOrder: string[] = []
    activateAndRevealWorkspaceSpy.mockImplementation(() => {
      callOrder.push('activate')
      return true
    })
    launchAiVaultSessionInNewTabSpy.mockImplementation(() => {
      callOrder.push('launch')
      return { tabId: null, runtimeLaunch: Promise.resolve({ status: 'created' }) }
    })
    const onOpened = vi.fn()
    const onAfterOpen = vi.fn()
    const onCancelled = vi.fn()
    openMinimalSidebarClosedSession(
      {
        kind: 'closed_session',
        sessionId: 'orca-display-123',
        providerSessionId: 'provider-real-999',
        workspaceId: 'twin-wt',
        hostId: 'runtime:mac',
        isStructuredChat: false,
        agent: 'codex',
        cwd: '/work/orca'
      },
      onAfterOpen,
      onOpened,
      onCancelled
    )
    await vi.waitFor(() => {
      expect(onOpened).toHaveBeenCalledTimes(1)
    })
    expect(callOrder).toEqual(['activate', 'launch'])
    expect(activateAndRevealWorkspaceSpy).toHaveBeenCalledWith('twin-wt', {
      executionHostId: 'runtime:mac',
      providesInitialSurface: true,
      revealInSidebar: false
    })
    expect(activateAiVaultStructuredSessionSpy).not.toHaveBeenCalled()
    expect(onAfterOpen).toHaveBeenCalledTimes(1)
    expect(onCancelled).not.toHaveBeenCalled()

    // N4: Disconnected paired host refuses instead of falling back to local launch.
    isWebRuntimeSessionActiveSpy.mockReturnValueOnce(false)
    const onCancelledDisconnected = vi.fn()
    openMinimalSidebarClosedSession(
      {
        kind: 'closed_session',
        sessionId: 'provider-real-999',
        workspaceId: 'twin-wt',
        hostId: 'runtime:mac',
        isStructuredChat: false,
        agent: 'codex',
        resumeCommand: 'codex resume provider-real-999'
      },
      vi.fn(),
      vi.fn(),
      onCancelledDisconnected
    )
    await vi.waitFor(() => {
      expect(onCancelledDisconnected).toHaveBeenCalledTimes(1)
    })
  })

  it('B5: missing CLI resumeCommand on Vault read failure or miss preserves closed session and never calls onOpened; delete returns false on read failure', async () => {
    const readFailureResult: AiVaultListResult = {
      sessions: [],
      issues: [
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal AiVaultScanIssue fixture.
        {
          agent: 'codex',
          kind: 'host',
          path: '/work/orca',
          message: 'Vault read failed'
        } as unknown as AiVaultListResult['issues'][number]
      ],
      scannedAt: ''
    }
    const listSessionsSpy = vi.fn(() => Promise.resolve(readFailureResult))
    const deleteSessionSpy = vi.fn(() => Promise.resolve({ outcome: 'deleted' }))
    setWindowApi({
      aiVault: { listSessions: listSessionsSpy, deleteSession: deleteSessionSpy }
    })

    const closedKey = 'session:local\u0000cli-missing-cmd'
    recordMinimalSidebarClosedSessions([
      [
        closedKey,
        makeClosedSession('cli-missing-cmd', '/work/orca', 5_000, {
          providerSessionId: 'cli-missing-cmd',
          agent: 'codex',
          isStructuredChat: false
        })
      ]
    ])

    const onOpened = vi.fn()
    const onAfterOpen = vi.fn()
    const onCancelled = vi.fn()
    openMinimalSidebarClosedSession(
      {
        kind: 'closed_session',
        sessionId: 'cli-missing-cmd',
        providerSessionId: 'cli-missing-cmd',
        workspaceId: 'repo::main',
        hostId: 'local',
        agent: 'codex',
        isStructuredChat: false,
        cwd: '/work/orca'
      },
      onAfterOpen,
      onOpened,
      onCancelled
    )
    await vi.waitFor(() => {
      expect(onCancelled).toHaveBeenCalledTimes(1)
    })
    expect(activateAndRevealWorkspaceSpy).not.toHaveBeenCalled()
    expect(launchAiVaultSessionInNewTabSpy).not.toHaveBeenCalled()
    expect(activateAiVaultStructuredSessionSpy).not.toHaveBeenCalled()
    expect(onOpened).not.toHaveBeenCalled()
    expect(onAfterOpen).not.toHaveBeenCalled()
    expect(readMinimalSidebarPrefs().closedSessions[closedKey]).toBeDefined()

    // Delete with the same read-failure result OR rejection must return false and never call deleteSession.
    const deletedOnIssue = await deleteTerminalAiVaultRecord({
      sessionId: 'cli-missing-cmd',
      providerSessionId: 'cli-missing-cmd',
      hostId: 'local',
      path: '/work/orca',
      agent: 'codex'
    })
    expect(deletedOnIssue).toBe(false)
    expect(deleteSessionSpy).not.toHaveBeenCalled()

    listSessionsSpy.mockRejectedValueOnce(new Error('IPC down'))
    const deletedOnReject = await deleteTerminalAiVaultRecord({
      sessionId: 'cli-missing-cmd',
      providerSessionId: 'cli-missing-cmd',
      hostId: 'local',
      path: '/work/orca',
      agent: 'codex'
    })
    expect(deletedOnReject).toBe(false)
    expect(deleteSessionSpy).not.toHaveBeenCalled()
  })
})
