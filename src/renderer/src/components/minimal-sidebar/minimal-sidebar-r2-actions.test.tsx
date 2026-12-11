// @vitest-environment happy-dom
import React from 'react'
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as BotHostsModule from '@/lib/bot-hosts'
import type * as RuntimeRevisionModule from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import type * as HostModule from '../../../../shared/execution-host/execution-host'
import type { Bot } from '../../../../shared/bot-types'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'

const toastErrorSpy = vi.fn()
const confirmSpy = vi.fn<(...args: unknown[]) => Promise<boolean>>(() => Promise.resolve(true))
const deleteOrcaChatSpy = vi.fn<(...args: unknown[]) => Promise<boolean>>(() =>
  Promise.resolve(true)
)
const closeUnifiedTabSpy = vi.fn()
const closeMountedTerminalLeafSpy = vi.fn<(...args: unknown[]) => boolean>(() => true)
const closeUnmountedTerminalSplitPaneSpy = vi.fn<(...args: unknown[]) => boolean>(() => true)
const retireAgentPaneAuthoritySpy = vi.fn()
const runWorktreeDeleteSpy = vi.fn()
const runWorktreeBatchDeleteSpy = vi.fn()
const activateAndRevealWorkspaceSpy = vi.fn<(...args: unknown[]) => boolean>(() => true)
const activateAiVaultStructuredSessionSpy = vi.fn<(...args: unknown[]) => Promise<boolean>>(() =>
  Promise.resolve(true)
)
const launchAiVaultSessionInNewTabSpy = vi.fn<(...args: unknown[]) => unknown>()
const isWebRuntimeSessionActiveSpy = vi.fn<(...args: unknown[]) => boolean>(() => true)
const getRuntimeEnvironmentRevisionSpy = vi.fn<(...args: unknown[]) => number | undefined>(() => 7)
const resolveContinuedRuntimeEnvironmentRevisionSpy = vi.fn<
  (...args: unknown[]) => number | undefined
>((_envId, rev) => (typeof rev === 'number' ? rev : undefined))
const deleteFolderWorkspaceUnlessUnsavedSpy = vi.fn<
  (...args: unknown[]) => Promise<boolean> | null
>(() => Promise.resolve(true))
const openBotHomeSpy = vi.fn<(...args: unknown[]) => boolean>(() => false)
const openBotSettingsPageSpy = vi.fn()
const callBotRpcSpy = vi.fn<(...args: unknown[]) => Promise<unknown>>(() => Promise.resolve({}))
const acknowledgeAgentsSpy = vi.fn()
const setWorkspaceUnreadByUserSpy = vi.fn()
const fetchFolderWorkspacesSpy = vi.fn<(...args: unknown[]) => Promise<void>>(() =>
  Promise.resolve()
)
let mockReadBots: Bot[] = []
let mockStoreState: Record<string, unknown> = {}

vi.mock('sonner', () => ({
  toast: {
    error: (...args: unknown[]) => toastErrorSpy(...args),
    success: vi.fn()
  }
}))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback?: string) => fallback ?? _key
}))
vi.mock('@/lib/keyboard/useShortcutLabel', () => ({
  useShortcutLabel: () => 'Ctrl+K'
}))
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => confirmSpy
}))
vi.mock('@/lib/agent-session/chat-deletion/orca-chat-delete', () => ({
  useDeleteOrcaChat: () => deleteOrcaChatSpy
}))
vi.mock('@/components/terminal-pane/layout/close/mounted-terminal-leaf-close-registry', () => ({
  closeMountedTerminalLeaf: (...args: unknown[]) => closeMountedTerminalLeafSpy(...args)
}))
vi.mock('@/store/terminals/retirement/terminal-pty-ownership-index', () => ({
  createTerminalPtyOwnershipIndex: () => ({})
}))
vi.mock(
  '@/components/right-sidebar/ai-vault/session-actions/ai-vault-unmounted-split-close',
  () => ({
    closeUnmountedTerminalSplitPane: (...args: unknown[]) =>
      closeUnmountedTerminalSplitPaneSpy(...args),
    collectTerminalTabLeafIds: (layout: { ptyIdsByLeafId?: Record<string, string> } | undefined) =>
      new Set(Object.keys(layout?.ptyIdsByLeafId ?? {}))
  })
)
vi.mock('@/components/sidebar/workspace-actions/deletion/delete-worktree-flow', () => ({
  runWorktreeDelete: (...args: unknown[]) => runWorktreeDeleteSpy(...args),
  runWorktreeBatchDelete: (...args: unknown[]) => runWorktreeBatchDeleteSpy(...args)
}))
vi.mock('@/components/sidebar/workspace-actions/deletion/folder-workspace-delete', () => ({
  deleteFolderWorkspaceUnlessUnsaved: (...args: unknown[]) =>
    deleteFolderWorkspaceUnlessUnsavedSpy(...args)
}))
vi.mock('@/app-shell/chrome/desktop-window-chrome', () => ({
  isPairedWebClientWindow: () => false
}))
vi.mock('@/lib/workspace/activation/worktree-activation', () => ({
  activateAndRevealWorkspace: (...args: unknown[]) => activateAndRevealWorkspaceSpy(...args)
}))
vi.mock('@/lib/agent-session/open/activate-ai-vault-structured-session', () => ({
  activateAiVaultStructuredSession: (...args: unknown[]) =>
    activateAiVaultStructuredSessionSpy(...args)
}))
vi.mock('@/lib/agent-session/resume/history/launch-ai-vault-session', () => ({
  launchAiVaultSessionInNewTab: (...args: unknown[]) => launchAiVaultSessionInNewTabSpy(...args)
}))
vi.mock(
  '@/components/right-sidebar/ai-vault/session-actions/ai-vault-session-launch-feedback',
  () => ({
    notifyAiVaultSessionQueued: vi.fn()
  })
)
vi.mock('@/runtime/web-session-tabs-sync/identity/web-runtime-session-environment', () => ({
  isWebRuntimeSessionActive: (...args: unknown[]) => isWebRuntimeSessionActiveSpy(...args)
}))
vi.mock(
  '@/runtime/rpc/environment-revisions/runtime-environment-revision',
  async (importOriginal) => {
    const actual = await importOriginal<typeof RuntimeRevisionModule>()
    return {
      ...actual,
      getRuntimeEnvironmentRevision: (...args: unknown[]) =>
        getRuntimeEnvironmentRevisionSpy(...args),
      resolveContinuedRuntimeEnvironmentRevision: (...args: unknown[]) =>
        resolveContinuedRuntimeEnvironmentRevisionSpy(...args)
    }
  }
)
vi.mock('@/lib/bot-catalog', () => ({
  openBotHome: (...args: unknown[]) => openBotHomeSpy(...args),
  readBots: () => mockReadBots,
  updateBot: vi.fn(() => Promise.resolve())
}))
vi.mock('@/components/bots/bot-settings-open', () => ({
  openBotSettingsPage: (...args: unknown[]) => openBotSettingsPageSpy(...args)
}))
vi.mock('@/components/bots/settings-view/bot-settings-place', () => ({
  setBotSettingsPlace: vi.fn()
}))
vi.mock('@/lib/bot-hosts', async (importOriginal) => {
  const actual = await importOriginal<typeof BotHostsModule>()
  return {
    ...actual,
    callBotRpc: (...args: unknown[]) => callBotRpcSpy(...args)
  }
})
vi.mock('@/store/index', () => ({
  useAppStore: Object.assign(
    (selector: (state: Record<string, unknown>) => unknown) => selector(mockStoreState),
    { getState: () => mockStoreState }
  )
}))

import { createMinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import { MinimalSidebarHeader } from './MinimalSidebarHeader'
import { MinimalSidebarRowItem } from './MinimalSidebarRow'
import { openMinimalSidebarClosedSession } from './minimal-sidebar-closed-session-resume'
import { readMinimalSidebarPrefs, resetMinimalSidebarPrefsForTest } from './minimal-sidebar-prefs'
import type {
  MinimalSidebarBotGroup,
  MinimalSidebarClosedSession,
  MinimalSidebarRow
} from './minimal-sidebar-types'
import { deleteTerminalAiVaultRecord } from './minimal-sidebar-vault-reconciliation'
import {
  openBotSettingsForEntity,
  useMinimalSidebarBotActions
} from './use-minimal-sidebar-bot-actions'
import { useMinimalSidebarClosedTabTracker } from './use-minimal-sidebar-closed-sessions'
import { useMinimalSidebarDeviceActions } from './use-minimal-sidebar-device-actions'
import { requestConfirmedWorktreeDelete } from './use-minimal-sidebar-project-actions'
import { useMinimalSidebarSessionActions } from './use-minimal-sidebar-session-actions'
import { readWorkspaceOpenSessions } from './use-minimal-sidebar-workspace-sessions'

function setWindowApi(api: Record<string, unknown>): void {
  Object.defineProperty(window, 'api', { configurable: true, writable: true, value: api })
}

function makeSessionRow(
  overrides: Partial<MinimalSidebarRow> & {
    readonly id: string
    readonly hostId: HostModule.ExecutionHostId
    readonly target: Extract<MinimalSidebarRow['target'], { kind: 'session' }>
  }
): MinimalSidebarRow {
  return {
    kind: 'session',
    botKey: null,
    botName: null,
    hostLabel: overrides.hostId === 'local' ? 'Local' : overrides.hostId,
    title: 'Session',
    summary: '',
    status: 'idle',
    unread: false,
    lastActivityAt: 100,
    repoName: 'Orca',
    branch: 'main',
    path: '/work/orca',
    selected: false,
    ...overrides
  }
}

describe('minimal-sidebar T6-A R2 actions, navigation, device/bot governance & UI regressions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMinimalSidebarPrefsForTest()
    mockReadBots = []
    mockStoreState = {
      settings: { skipDeleteChatConfirm: false, skipDeleteWorktreeConfirm: false },
      unifiedTabsByWorktree: {},
      terminalLayoutsByTabId: {},
      agentStatusByPaneKey: new Map(),
      repos: [],
      worktreesByRepo: {},
      folderWorkspaces: [],
      projectGroups: [],
      sshTargetLabels: new Map<string, string>(),
      closeUnifiedTab: closeUnifiedTabSpy,
      retireAgentPaneAuthority: retireAgentPaneAuthoritySpy,
      acknowledgeAgents: acknowledgeAgentsSpy,
      setWorkspaceUnreadByUser: setWorkspaceUnreadByUserSpy,
      fetchFolderWorkspaces: fetchFolderWorkspacesSpy,
      setRightSidebarTab: vi.fn(),
      setRightSidebarOpen: vi.fn()
    }
    setWindowApi({
      aiVault: {
        listSessions: vi.fn(() => Promise.resolve({ sessions: [], issues: [], scannedAt: '' })),
        deleteSession: vi.fn(() => Promise.resolve({ outcome: 'deleted' }))
      },
      ssh: {
        listTargets: vi.fn(() => Promise.resolve([])),
        checkRemoveTarget: vi.fn(() => Promise.resolve({ ok: true })),
        removeTarget: vi.fn(() => Promise.resolve({ ok: true }))
      }
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('N1: deleting one split-pane CLI session closes only that pane and never closes sibling running panes', async () => {
    const leafA = '11111111-1111-4111-8111-111111111111'
    const leafB = '22222222-2222-4222-8222-222222222222'
    mockStoreState.unifiedTabsByWorktree = {
      'wt-1': [{ id: 'utab-1', entityId: 'term-1', contentType: 'terminal' }]
    }
    mockStoreState.terminalLayoutsByTabId = {
      'term-1': { ptyIdsByLeafId: { [leafA]: 'pty-a', [leafB]: 'pty-b' } }
    }
    const { result } = renderHook(() =>
      useMinimalSidebarSessionActions({
        onMarkSessionDeleted: vi.fn(),
        promptRename: vi.fn(() => Promise.resolve(null))
      })
    )
    const splitRow = makeSessionRow({
      id: `tab:local\u0000wt-1\u0000utab-1\u0000term-1:${leafA}`,
      hostId: 'local',
      title: 'Pane A',
      target: {
        kind: 'session',
        worktreeId: 'wt-1',
        hostId: 'local',
        tabId: 'utab-1',
        paneKey: `term-1:${leafA}`,
        sessionId: null,
        isStructuredChat: false
      }
    })

    await act(async () => {
      await result.current.handleDeleteSession(splitRow)
    })
    expect(closeMountedTerminalLeafSpy).toHaveBeenCalledWith('term-1', leafA)
    expect(closeUnifiedTabSpy).not.toHaveBeenCalled()

    // Single-pane tab still closes the whole tab cleanly.
    mockStoreState.terminalLayoutsByTabId = {
      'term-1': { ptyIdsByLeafId: { [leafA]: 'pty-a' } }
    }
    await act(async () => {
      await result.current.handleDeleteSession(splitRow)
    })
    expect(closeUnifiedTabSpy).toHaveBeenCalledWith('utab-1')
  })

  it('B2: desktop Recipe VM runtime-ssh-* branch forces confirmation via runWorktreeBatchDelete even when skipDeleteWorktreeConfirm is true', () => {
    mockStoreState.settings = { skipDeleteWorktreeConfirm: true }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Recipe VM child Worktree fixture.
    const vmChild = {
      id: 'repo-vm::feat-1',
      repoId: 'repo-vm',
      branch: 'feat-1',
      displayName: 'feat-1',
      isMainWorktree: false,
      hostId: 'ssh:runtime-ssh-vm42'
    } as unknown as Worktree
    requestConfirmedWorktreeDelete(vmChild, 'ssh:runtime-ssh-vm42')
    expect(runWorktreeBatchDeleteSpy).toHaveBeenCalledWith(
      [{ id: vmChild.id, hostId: 'ssh:runtime-ssh-vm42', instanceId: undefined }],
      { forceConfirm: true }
    )
    expect(runWorktreeDeleteSpy).not.toHaveBeenCalled()

    // Direct user SSH target (non runtime-ssh-*) still routes through runWorktreeDelete (unconditional forget modal).
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal direct SSH Worktree fixture.
    const directSshChild = {
      id: 'repo-ssh::feat-2',
      repoId: 'repo-ssh',
      branch: 'feat-2',
      displayName: 'feat-2',
      isMainWorktree: false,
      hostId: 'ssh:prod-box'
    } as unknown as Worktree
    requestConfirmedWorktreeDelete(directSshChild, 'ssh:prod-box')
    expect(runWorktreeDeleteSpy).toHaveBeenCalledWith(directSshChild.id, {
      expectedHostId: 'ssh:prod-box',
      expectedInstanceId: undefined
    })
  })

  it('N6: pins hostPairingRevision BEFORE extra confirmation when skipDeleteChatConfirm=true and aborts if host re-pairs while dialog is open', async () => {
    mockStoreState.settings = { skipDeleteChatConfirm: true }
    let currentPairingAlive = true
    getRuntimeEnvironmentRevisionSpy.mockImplementation(() => 7)
    resolveContinuedRuntimeEnvironmentRevisionSpy.mockImplementation((_env, rev) =>
      currentPairingAlive && rev === 7 ? 7 : undefined
    )
    confirmSpy.mockImplementationOnce(async () => {
      // Simulate the paired environment disconnecting and re-pairing to a different machine while the modal is open.
      currentPairingAlive = false
      return true
    })
    const { result } = renderHook(() =>
      useMinimalSidebarSessionActions({
        onMarkSessionDeleted: vi.fn(),
        promptRename: vi.fn(() => Promise.resolve(null))
      })
    )
    const remoteChatRow = makeSessionRow({
      id: 'session:runtime:mac\u0000chat-1',
      hostId: 'runtime:mac',
      title: 'Remote Chat',
      path: '/mac/app',
      target: {
        kind: 'session',
        worktreeId: 'wt-mac',
        hostId: 'runtime:mac',
        tabId: 'tab-mac',
        paneKey: 'chat:chat-1',
        sessionId: 'chat-1',
        isStructuredChat: true
      }
    })

    await act(async () => {
      await result.current.handleDeleteSession(remoteChatRow)
    })
    expect(deleteOrcaChatSpy).not.toHaveBeenCalled()
    expect(toastErrorSpy).toHaveBeenCalled()

    // When pairing stays unchanged, pinned revision 7 is passed through to deleteOrcaChat.
    currentPairingAlive = true
    confirmSpy.mockImplementationOnce(async () => true)
    await act(async () => {
      await result.current.handleDeleteSession(remoteChatRow)
    })
    expect(deleteOrcaChatSpy).toHaveBeenCalledWith({
      hostId: 'runtime:mac',
      sessionId: 'chat-1',
      pairingRevision: 7
    })
  })

  it('N3: paired-HUB SSH branch uses physical SSH host for Delete branch and closed-tab tracking', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal paired-HUB SSH child Worktree fixture.
    const hubSshChild = {
      id: 'repo-hub::feat-ssh',
      repoId: 'repo-hub',
      branch: 'feat-ssh',
      displayName: 'feat-ssh',
      isMainWorktree: false,
      hostId: 'ssh:hub-target',
      runtimeOwnerEnvironmentId: 'hub-1'
    } as unknown as Worktree
    const { result } = renderHook(() =>
      useMinimalSidebarSessionActions({
        onMarkSessionDeleted: vi.fn(),
        promptRename: vi.fn(() => Promise.resolve(null))
      })
    )
    const row = makeSessionRow({
      id: 'session:runtime:hub-1\u0000s-1',
      hostId: 'runtime:hub-1',
      title: 'SSH Chat',
      branch: 'feat-ssh',
      path: '/hub/feat',
      target: {
        kind: 'session',
        worktreeId: hubSshChild.id,
        hostId: 'ssh:hub-target',
        tabId: 'tab-1',
        paneKey: 'chat:s-1',
        sessionId: 's-1',
        isStructuredChat: true,
        worktree: hubSshChild
      }
    })
    act(() => {
      result.current.handleDeleteSessionBranch(row)
    })
    expect(runWorktreeBatchDeleteSpy).toHaveBeenCalledWith(
      [{ id: hubSshChild.id, hostId: 'ssh:hub-target', instanceId: undefined }],
      { forceConfirm: true }
    )

    // Closed-tab tracker checks physicalHostId against live worktree identities and records immediately.
    const activeWorktrees = new Set([composeWorktreeHostIdentity('ssh:hub-target', hubSshChild.id)])
    const deletedRef = { current: new Set<string>() }
    const snapshot: MinimalSidebarClosedSession = {
      sessionId: 's-1',
      workspaceId: hubSshChild.id,
      hostId: 'runtime:hub-1',
      physicalHostId: 'ssh:hub-target',
      projectKey: 'repo:runtime:hub-1\u0000repo-hub',
      projectName: 'Hub Repo',
      title: 'SSH Chat',
      path: '/hub/feat',
      closedAt: 100
    }
    const { rerender } = renderHook(
      ({ snapshots }) =>
        useMinimalSidebarClosedTabTracker({
          openSessionSnapshots: snapshots,
          activeWorktreeIdentities: activeWorktrees,
          deletedSessionKeysRef: deletedRef
        }),
      {
        initialProps: {
          snapshots: new Map<string, MinimalSidebarClosedSession>([
            ['session:runtime:hub-1\u0000s-1', snapshot]
          ])
        }
      }
    )
    rerender({ snapshots: new Map() })
    expect(
      readMinimalSidebarPrefs().closedSessions['session:runtime:hub-1\u0000s-1']
    ).toMatchObject({
      hostId: 'runtime:hub-1',
      physicalHostId: 'ssh:hub-target'
    })
  })

  it('B5 + N4: terminal delete uses providerSession.id, missing CLI resumeCommand queries Vault without falling into structured, and paired CLI restore activates target host & treats null tabId created outcome as success', async () => {
    // B5: readWorkspaceOpenSessions preserves providerSessionId separately from orcaSessionId.
    const statusMap = Object.assign(
      new Map([
        [
          'term-cli:main',
          {
            state: 'done',
            prompt: 'fix',
            agentType: 'codex',
            orcaSessionId: 'orca-display-123',
            providerSession: { id: 'provider-real-999' },
            updatedAt: 500
          }
        ]
      ]),
      { projection: { list: () => [] } }
    )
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
    expect(snapshots[0]?.sessionId).toBe('orca-display-123')
    expect(snapshots[0]?.providerSessionId).toBe('provider-real-999')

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

  it('B21: deleting an SSH host that only has Folder Workspaces confirms and cleans up folders before removing SSH target', async () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal FolderWorkspace fixture.
    const sshFolder = {
      id: 'fw-ssh-1',
      name: 'Remote Folder',
      folderPath: '/srv/docs',
      connectionId: 'box-1',
      isArchived: false
    } as unknown as FolderWorkspace
    mockStoreState.folderWorkspaces = [sshFolder]
    const removeTargetSpy = vi.fn(() => Promise.resolve({ ok: true }))
    setWindowApi({
      ssh: {
        listTargets: vi.fn(() => Promise.resolve([])),
        checkRemoveTarget: vi.fn(() => Promise.resolve({ ok: true })),
        removeTarget: removeTargetSpy
      }
    })
    const { result } = renderHook(() =>
      useMinimalSidebarDeviceActions({
        hidePeekImmediate: vi.fn(),
        onOpenNewBotDialog: vi.fn(),
        onOpenHiddenDevicesDialog: vi.fn(),
        onOpenSshRemoveDialog: vi.fn(),
        onOpenManagedSshRemoveDialog: vi.fn(),
        promptRename: vi.fn(() => Promise.resolve(null))
      })
    )
    const sshDevice = {
      id: 'ssh:box-1' as const,
      kind: 'ssh' as const,
      label: 'Box 1',
      defaultLabel: 'Box 1',
      fullName: 'Box 1',
      hasAlias: false,
      online: true,
      sshTargetId: 'box-1',
      counts: { needsYou: 0, failed: 0, working: 0, doneUnread: 0, urgent: 0 },
      urgentCount: 0,
      dotTone: 'online' as const,
      countTone: null
    }

    await act(async () => {
      await result.current.handleRemoveDevice(sshDevice)
    })
    expect(confirmSpy).toHaveBeenCalledTimes(1)
    expect(deleteFolderWorkspaceUnlessUnsavedSpy).toHaveBeenCalledWith(
      expect.any(Function),
      'fw-ssh-1',
      'ssh:box-1'
    )
    expect(removeTargetSpy).toHaveBeenCalledWith({ id: 'box-1' })

    // If folder deletion is blocked by unsaved files (returns null), SSH target must NOT be removed.
    removeTargetSpy.mockClear()
    deleteFolderWorkspaceUnlessUnsavedSpy.mockReturnValueOnce(null)
    await act(async () => {
      await result.current.handleRemoveDevice(sshDevice)
    })
    expect(removeTargetSpy).not.toHaveBeenCalled()
  })

  it('B22: cold folded Bot mark-read fetches chatTree to clear unread Topics; remote same-ID Bot settings refuses bare-ID collision fallback', async () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Bot fixtures.
    const localBot = {
      id: 'shared-bot',
      name: 'Local Bot',
      hostId: 'local',
      folderWorkspaceId: 'home-l'
    } as unknown as Bot
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Bot fixtures.
    const remoteBot = {
      id: 'shared-bot',
      name: 'Remote Bot',
      hostId: 'runtime:mac',
      folderWorkspaceId: 'home-r'
    } as unknown as Bot
    mockReadBots = [localBot, remoteBot]
    openBotHomeSpy.mockReturnValue(false)

    const opened = await openBotSettingsForEntity(remoteBot)
    expect(opened).toBe(false)
    expect(fetchFolderWorkspacesSpy).toHaveBeenCalledWith({ runtimeEnvironmentId: 'mac' })
    expect(openBotSettingsPageSpy).not.toHaveBeenCalled()
    expect(toastErrorSpy).toHaveBeenCalled()

    // Cold folded Bot mark-read fetches bots.chatTree and marks unread Topics seen!
    const liveCache = createMinimalSidebarLiveBotCache()
    callBotRpcSpy.mockImplementation(async (_bot, method) =>
      method === 'bots.chatTree'
        ? {
            chats: [
              {
                chatId: 'topic-unread-1',
                title: 'Unread Topic',
                origin: 'side',
                live: 'idle',
                lastActiveAt: 500,
                unread: true,
                turnDone: { paneKey: 'chat:topic-unread-1', at: 500 },
                closed: false,
                running: [],
                runningTotal: 0,
                finished: [],
                finishedTotal: 0,
                failedTotal: 0
              }
            ],
            workspaceChats: {}
          }
        : {}
    )
    const { result } = renderHook(() =>
      useMinimalSidebarBotActions({
        liveCache,
        onShareBot: vi.fn(),
        promptRename: vi.fn(() => Promise.resolve(null))
      })
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal folded BotGroup fixture.
    const foldedGroup = {
      bot: { botKey: 'runtime:mac:shared-bot', bot: remoteBot, offline: false },
      homeRow: null,
      topicRows: [],
      rows: []
    } as unknown as MinimalSidebarBotGroup

    await act(async () => {
      result.current.handleMarkBotRead(foldedGroup)
    })
    await vi.waitFor(() => {
      expect(callBotRpcSpy).toHaveBeenCalledWith(remoteBot, 'bots.chats.seen', {
        sessionIds: ['topic-unread-1']
      })
    })
    expect(acknowledgeAgentsSpy).toHaveBeenCalledWith(
      ['chat:topic-unread-1'],
      undefined,
      'explicit'
    )
  })

  it('B17 + B25: header Sessions/Bots badges display blue working count when urgent=0, and settled drawers wire onInspectAttributedItems', () => {
    const noop = vi.fn()
    const deviceMenuHandlers = {
      hiddenDeviceCount: 0,
      onRenameDevice: noop,
      onResetDeviceAlias: noop,
      onToggleDeviceConnection: noop,
      onHideDevice: noop,
      onRemoveDevice: noop,
      onOpenHiddenDevices: noop,
      onOpenRemoteSettings: noop
    }
    const { container } = render(
      <MinimalSidebarHeader
        view="status"
        fuseProjectBots
        sessionUrgentCount={0}
        sessionWorkingCount={1}
        sessionUrgentTone="blue"
        botCount={2}
        botUrgentCount={0}
        botWorkingCount={1}
        botUrgentTone="blue"
        devices={[]}
        activeDevice="all"
        query=""
        searchInputRef={React.createRef<HTMLInputElement>()}
        onSelectView={noop}
        onToggleFuseProjectBots={noop}
        onSelectDevice={noop}
        onQueryChange={noop}
        onOpenPalette={noop}
        onOpenAddProject={noop}
        onOpenNewWorkspace={noop}
        onOpenNewBot={noop}
        deviceMenuHandlers={deviceMenuHandlers}
      />
    )
    const badges = container.querySelectorAll('.orca-ms-view-cnt')
    expect(badges[0]?.textContent).toBe('1')
    expect(badges[0]?.className).toContain('is-blue')
    expect(badges[1]?.textContent).toBe('1')
    expect(badges[1]?.className).toContain('is-blue')

    // B25: Verify MinimalSidebar wires onInspectAttributedItems & pinnedPeekRowId into every settled drawer RowItem.
    const sidebarSource = readFileSync(resolve(__dirname, 'MinimalSidebar.tsx'), 'utf8')
    const rowItemBlocks = sidebarSource.match(/<MinimalSidebarRowItem[\s\S]*?\/>/g) ?? []
    expect(rowItemBlocks.length).toBeGreaterThanOrEqual(3)
    for (const block of rowItemBlocks) {
      expect(block).toContain('onInspectAttributedItems={handleTogglePinnedPeek}')
      expect(block).toContain('pinnedPeekRowId={pinnedPeekRowId}')
    }

    const inspectSpy = vi.fn()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal settled row with attributed item.
    const settledRowWithItem = {
      ...makeSessionRow({
        id: 'chat:local:b:t1',
        hostId: 'local',
        title: 'Settled Topic',
        target: {
          kind: 'session',
          worktreeId: 'w',
          hostId: 'local',
          tabId: 't',
          paneKey: 'p',
          sessionId: null,
          isStructuredChat: false
        }
      }),
      kind: 'chat' as const,
      settledState: 'settled' as const,
      attributedItems: [
        {
          uid: 'i-1',
          number: 1,
          title: 'Follow up',
          itemStatus: 'waiting' as const,
          status: 'idle' as const,
          summary: '',
          unread: false,
          lastActivityAt: 100,
          item: { uid: 'i-1', status: 'waiting' }
        }
      ]
    } as unknown as MinimalSidebarRow
    const { container: rowContainer } = render(
      <MinimalSidebarRowItem
        row={settledRowWithItem}
        query=""
        now={200}
        action="restore"
        pinnedPeekRowId={null}
        onSelect={noop}
        onRestore={noop}
        onHoverStart={noop}
        onHoverEnd={noop}
        onInspectAttributedItems={inspectSpy}
      />
    )
    const badgeBtn = rowContainer.querySelector<HTMLButtonElement>('[data-attributed-items="1"]')
    expect(badgeBtn).not.toBeNull()
    fireEvent.click(badgeBtn!)
    expect(inspectSpy).toHaveBeenCalledTimes(1)
  })
})
