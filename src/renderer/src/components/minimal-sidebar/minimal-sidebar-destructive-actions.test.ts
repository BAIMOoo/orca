// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerMountedTerminalLeafCloser } from '@/components/terminal-pane/layout/close/mounted-terminal-leaf-close-registry'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import { replaceRuntimeEnvironmentRevisions } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import { clearRuntimeCompatibilityCache } from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { useAppStore } from '@/store/index'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { makeStructuredChatTab, makeUnifiedTab } from '@/store/slices/tabs/tab-group.test-fixture'
import { useRunningTerminalCloseConfirmStore } from '@/store/slices/tabs/closing/running-terminal-close-confirm'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import type { Repo } from '../../../../shared/repository/repo-types'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { readMinimalSidebarPrefs, resetMinimalSidebarPrefsForTest } from './minimal-sidebar-prefs'
import type {
  MinimalSidebarClosedSession,
  MinimalSidebarDevice,
  MinimalSidebarProject,
  MinimalSidebarRow
} from './minimal-sidebar-types'
import { useMinimalSidebarClosedTabTracker } from './use-minimal-sidebar-closed-sessions'
import { useMinimalSidebarDeviceActions } from './use-minimal-sidebar-device-actions'
import {
  requestConfirmedWorktreeDelete,
  useMinimalSidebarProjectActions
} from './use-minimal-sidebar-project-actions'
import { useMinimalSidebarSessionActions } from './use-minimal-sidebar-session-actions'

const confirm = vi.fn<() => Promise<boolean>>()
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => confirm
}))

function useSessionActions() {
  return useMinimalSidebarSessionActions({
    onMarkSessionDeleted: () => {},
    promptRename: async () => null
  })
}

function makeSessionRow(
  target: Extract<MinimalSidebarRow['target'], { kind: 'session' }>,
  hostId: ExecutionHostId = target.hostId
): MinimalSidebarRow {
  return {
    id: target.sessionId ?? target.paneKey,
    kind: 'session',
    hostId,
    hostLabel: hostId,
    sessionId: target.sessionId,
    botKey: null,
    botName: null,
    title: 'Session',
    summary: '',
    status: 'idle',
    unread: false,
    lastActivityAt: 100,
    repoName: '',
    branch: '',
    path: '/work/app',
    selected: false,
    target
  }
}

const counts = { needsYou: 0, failed: 0, working: 0, doneUnread: 0, urgent: 0 }
const settings = getDefaultSettings('/home/test')

describe('minimal-sidebar destructive action safeguards', () => {
  beforeEach(() => {
    confirm.mockReset()
    confirm.mockResolvedValue(true)
    useAppStore.setState({
      settings: {
        ...settings,
        skipDeleteChatConfirm: true,
        skipDeleteWorktreeConfirm: true
      }
    })
  })

  afterEach(() => {
    useRunningTerminalCloseConfirmStore.getState().dismissRunningTerminalClose()
    replaceRuntimeEnvironmentRevisions([])
    clearRuntimeCompatibilityCache()
    resetMinimalSidebarPrefsForTest()
    window.localStorage.clear()
    Reflect.deleteProperty(window, 'api')
    useAppStore.setState(useAppStore.getInitialState())
  })

  it('requires consent for a skipped chat confirmation and fences a re-pair during consent', async () => {
    let revision = 7
    function publishPairing() {
      replaceRuntimeEnvironmentRevisions([{ id: 'mac', createdAt: 1, pairingRevision: revision }])
    }
    publishPairing()
    const remoteChats = new Set(['old-host-chat'])
    const replacementChats = new Set(['old-host-chat'])
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        runtimeEnvironments: {
          call: async (request: {
            method: string
            params?: { sessionId?: string }
            expectedEnvironmentPairingRevision?: number
          }) => {
            if (request.method === 'status.get') {
              return createCompatibleRuntimeStatusResponse()
            }
            if (
              request.method !== 'agentSession.delete' ||
              request.expectedEnvironmentPairingRevision !== revision
            ) {
              return {
                id: 'delete',
                ok: false,
                error: { code: 'runtime_environment_pairing_changed', message: 'Pairing changed' }
              }
            }
            const chats = revision === 7 ? remoteChats : replacementChats
            chats.delete(request.params?.sessionId ?? '')
            return {
              id: 'delete',
              ok: true,
              result: { outcome: 'deleted' },
              _meta: { runtimeId: 'remote-runtime' }
            }
          }
        }
      }
    })
    const row = makeSessionRow({
      kind: 'session',
      hostId: 'runtime:mac',
      worktreeId: 'repo::mac',
      tabId: 'tab-mac',
      paneKey: 'chat:old-host-chat',
      sessionId: 'old-host-chat',
      isStructuredChat: true
    })
    const { result } = renderHook(useSessionActions)
    const remove = () =>
      act(async () => {
        await result.current.handleDeleteSession(row)
      })

    confirm.mockResolvedValueOnce(false)
    await remove()
    expect([...remoteChats]).toEqual(['old-host-chat'])

    await remove()
    expect([...remoteChats]).toEqual([])

    confirm.mockImplementationOnce(async () => {
      revision = 8
      publishPairing()
      return true
    })
    await remove()
    expect([...replacementChats]).toEqual(['old-host-chat'])
  })

  it('keeps a busy structured tab open until the native close confirmation is accepted', async () => {
    const worktreeId = 'folder:docs'
    const tab = makeStructuredChatTab({ id: 'tab-chat', worktreeId, entityId: 'chat-1' })
    useAppStore.setState({ unifiedTabsByWorktree: { [worktreeId]: [tab] } })
    const row = makeSessionRow({
      kind: 'session',
      hostId: 'local',
      worktreeId,
      tabId: 'tab-chat',
      paneKey: 'chat:chat-1',
      sessionId: 'chat-1',
      isStructuredChat: true
    })
    const { result } = renderHook(useSessionActions)
    await act(async () => {
      result.current.handleCloseSessionTab(row)
    })
    expect(useAppStore.getState().unifiedTabsByWorktree[worktreeId]).toEqual([tab])
    expect(
      useRunningTerminalCloseConfirmStore.getState().runningTerminalCloseConfirm?.copyKind
    ).toBe('chat-agent')
    useRunningTerminalCloseConfirmStore.getState().confirmRunningTerminalClose()
    expect(useAppStore.getState().unifiedTabsByWorktree[worktreeId] ?? []).toEqual([])
  })

  it('deletes one terminal pane and preserves its sibling in the same tab', async () => {
    const target = '11111111-1111-4111-8111-111111111111'
    const sibling = '22222222-2222-4222-8222-222222222222'
    const remaining = new Set([target, sibling])
    const tab = makeUnifiedTab({
      id: 'unified',
      worktreeId: 'wt',
      groupId: 'group',
      entityId: 'terminal',
      contentType: 'terminal'
    })
    useAppStore.setState({
      unifiedTabsByWorktree: { wt: [tab] },
      terminalLayoutsByTabId: {
        terminal: {
          root: null,
          activeLeafId: target,
          expandedLeafId: null,
          ptyIdsByLeafId: { [target]: 'pty-a', [sibling]: 'pty-b' }
        }
      }
    })
    const unregister = registerMountedTerminalLeafCloser('terminal', (leaf) =>
      remaining.delete(leaf)
    )
    try {
      const row = makeSessionRow({
        kind: 'session',
        hostId: 'local',
        worktreeId: 'wt',
        tabId: 'unified',
        paneKey: `terminal:${target}`,
        sessionId: null,
        isStructuredChat: false
      })
      const { result } = renderHook(useSessionActions)
      await act(async () => {
        await result.current.handleDeleteSession(row)
      })
      expect([...remaining]).toEqual([sibling])
      expect(useAppStore.getState().unifiedTabsByWorktree.wt).toEqual([tab])
      useAppStore.setState({ terminalLayoutsByTabId: {} })
      await act(async () => {
        await result.current.handleDeleteSession(row)
      })
      expect(useAppStore.getState().unifiedTabsByWorktree.wt ?? []).toEqual([])
    } finally {
      unregister()
    }
  })

  it('requires native project, Recipe VM, and direct SSH confirmations and refuses branch deletion for folders', async () => {
    const vmHost = 'ssh:runtime-ssh-vm42'
    const repo: Repo = {
      id: 'vm',
      displayName: 'VM app',
      path: '/vm/app',
      addedAt: 1,
      badgeColor: '',
      connectionId: 'runtime-ssh-vm42'
    }
    const branch = makeWorktree({ id: 'vm::branch', repoId: repo.id, hostId: vmHost })
    const directRepo: Repo = { ...repo, id: 'direct', connectionId: 'prod' }
    const direct = makeWorktree({ id: 'direct::branch', repoId: 'direct', hostId: 'ssh:prod' })
    useAppStore.setState({
      repos: [repo, directRepo],
      worktreesByRepo: { vm: [branch], direct: [direct] }
    })
    const project: MinimalSidebarProject = {
      projectKey: 'repo:ssh:runtime-ssh-vm42\u0000vm',
      sourceKind: 'repo',
      repo,
      name: 'VM app',
      path: '/vm/app',
      hostId: vmHost,
      hostLabel: 'VM',
      primaryWorktreeId: 'vm::main',
      emptyChildWorktrees: [branch],
      sessions: [],
      highestStatus: 'idle',
      counts,
      lastActivityAt: 100
    }
    const { result } = renderHook(useMinimalSidebarProjectActions)
    await act(async () => {
      await result.current.handleRemoveProject(project)
    })
    expect(useAppStore.getState()).toMatchObject({
      activeModal: 'confirm-remove-folder',
      modalData: { repoId: 'vm', hostId: vmHost }
    })
    act(() => {
      result.current.handleCleanupEmptyBranch(project, branch)
    })
    expect(useAppStore.getState()).toMatchObject({
      activeModal: 'delete-worktree',
      modalData: { worktreeId: 'vm::branch', allowSkipConfirm: false }
    })
    requestConfirmedWorktreeDelete(direct, 'ssh:prod')
    expect(useAppStore.getState()).toMatchObject({
      activeModal: 'forget-ssh-workspace',
      modalData: { worktreeId: 'direct::branch' }
    })
    useAppStore.getState().closeModal()
    const { result: sessions } = renderHook(useSessionActions)
    const folderBranch = makeWorktree({ id: 'folder:docs', repoId: 'folder-workspace:docs' })
    act(() => {
      sessions.current.handleDeleteSessionBranch(
        makeSessionRow({
          kind: 'session',
          hostId: 'local',
          worktreeId: folderBranch.id,
          worktree: folderBranch,
          tabId: 'tab',
          paneKey: 'chat:s1',
          sessionId: 's1',
          isStructuredChat: true
        })
      )
    })
    expect(useAppStore.getState().activeModal).toBe('none')
  })

  it('removes associated folders before their SSH host and stops if folder removal fails', async () => {
    const folder = makeFolderWorkspace({ id: 'docs', connectionId: 'box', folderPath: '/srv/docs' })
    const remaining = new Set(['ssh:box', 'docs'])
    let allowFolderRemoval = false
    useAppStore.setState({
      folderWorkspaces: [folder],
      deleteFolderWorkspace: async (id, options) =>
        allowFolderRemoval && options?.executionHostId === 'ssh:box' && remaining.delete(id)
    })
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        ssh: {
          checkRemoveTarget: async () => {},
          removeTarget: async ({ id }: { id: string }) => {
            expect([...remaining]).toEqual(['ssh:box'])
            remaining.delete(`ssh:${id}`)
          }
        }
      }
    })
    const device: MinimalSidebarDevice = {
      id: 'ssh:box',
      kind: 'ssh',
      label: 'Box',
      defaultLabel: 'Box',
      fullName: 'Box',
      hasAlias: false,
      online: true,
      sshTargetId: 'box',
      counts,
      urgentCount: 0,
      dotTone: 'online',
      countTone: null
    }
    const dialogTargets: string[] = []
    const { result } = renderHook(() =>
      useMinimalSidebarDeviceActions({
        hidePeekImmediate: () => {},
        onOpenNewBotDialog: () => {},
        onOpenHiddenDevicesDialog: () => {},
        onOpenSshRemoveDialog: ({ targetId }) => {
          dialogTargets.push(targetId)
        },
        onOpenManagedSshRemoveDialog: () => {},
        promptRename: async () => null
      })
    )
    const remove = () =>
      act(async () => {
        await result.current.handleRemoveDevice(device)
      })
    confirm.mockResolvedValueOnce(false)
    allowFolderRemoval = true
    await remove()
    expect([...remaining]).toEqual(['ssh:box', 'docs'])
    allowFolderRemoval = false
    await remove()
    expect([...remaining]).toEqual(['ssh:box', 'docs'])
    allowFolderRemoval = true
    await remove()
    expect([...remaining]).toEqual([])

    remaining.add('ssh:box')
    useAppStore.setState({
      folderWorkspaces: [],
      repos: [
        {
          id: 'repo',
          displayName: 'App',
          path: '/srv/app',
          addedAt: 1,
          badgeColor: '',
          connectionId: 'box'
        }
      ]
    })
    await remove()
    expect(dialogTargets).toEqual(['box'])
    expect([...remaining]).toEqual(['ssh:box'])
  })

  it('N3: paired-HUB SSH branch uses physical SSH host for Delete branch and closed-tab tracking', () => {
    const hubSshChild = makeWorktree({
      id: 'repo-hub::feat-ssh',
      repoId: 'repo-hub',
      branch: 'feat-ssh',
      displayName: 'feat-ssh',
      isMainWorktree: false,
      hostId: 'ssh:hub-target',
      runtimeOwnerEnvironmentId: 'hub-1'
    })
    const repo: Repo = {
      id: 'repo-hub',
      displayName: 'Hub',
      path: '/hub',
      addedAt: 1,
      badgeColor: '',
      connectionId: 'hub-target',
      executionHostId: 'runtime:hub-1'
    }
    useAppStore.setState({ repos: [repo], worktreesByRepo: { 'repo-hub': [hubSshChild] } })
    const { result } = renderHook(useSessionActions)
    const row = makeSessionRow(
      {
        kind: 'session',
        worktreeId: hubSshChild.id,
        hostId: 'ssh:hub-target',
        tabId: 'tab-1',
        paneKey: 'chat:s-1',
        sessionId: 's-1',
        isStructuredChat: true,
        worktree: hubSshChild
      },
      'runtime:hub-1'
    )
    act(() => {
      result.current.handleDeleteSessionBranch(row)
    })
    expect(useAppStore.getState()).toMatchObject({
      activeModal: 'delete-worktree',
      modalData: {
        worktreeDeleteIdentities: [{ id: 'repo-hub::feat-ssh', hostId: 'ssh:hub-target' }],
        allowSkipConfirm: false
      }
    })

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
})
