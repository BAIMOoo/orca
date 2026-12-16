// @vitest-environment happy-dom
import { useEffect } from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import {
  closeCanvas,
  readGlobalCanvasVisibility,
  setCanvasOpen
} from '@/components/global-canvas/core/global-canvas-visibility-store'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import MinimalSidebar from './MinimalSidebar'
import {
  MinimalSidebarSharedOwnerProvider,
  useMinimalSidebarCanvasData,
  useMinimalSidebarSharedOwner
} from './MinimalSidebarSharedOwnerProvider'
import {
  recordMinimalSidebarClosedSessions,
  resetMinimalSidebarPrefsForTest,
  setMinimalSidebarView,
  toggleMinimalSidebarSectionFold
} from './minimal-sidebar-prefs'
import { useMinimalSidebarTabStatus } from './use-minimal-sidebar-tab-status'

vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => async () => true
}))

const folderId = 'canvas-folder'
const worktreeId = folderWorkspaceKey(folderId)
const FIXED_AT = 1_700_000_050_000
const sessionTab: Tab = {
  id: 'canvas-tab',
  entityId: 'canvas-session',
  worktreeId,
  groupId: 'group',
  contentType: 'agent-session',
  agentSessionAgent: 'codex',
  label: 'Before collapse',
  customLabel: null,
  color: null,
  sortOrder: 0,
  createdAt: 100
}

type Observed = {
  owner: ReturnType<typeof useMinimalSidebarSharedOwner>
  data: ReturnType<typeof useMinimalSidebarCanvasData>
}

function Observe({ observe }: { observe: (value: Observed) => void }): null {
  const owner = useMinimalSidebarSharedOwner()
  const data = useMinimalSidebarCanvasData()
  useEffect(() => observe({ owner, data }), [observe, owner, data])
  return null
}

afterEach(() => {
  cleanup()
  closeCanvas()
  window.localStorage.clear()
  resetMinimalSidebarPrefsForTest()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

it('preserves the sole live owner and active/settled rows when Mod+B collapses the sidebar', () => {
  setMinimalSidebarView('status')
  recordMinimalSidebarClosedSessions([
    [
      'session:local\u0000archived',
      {
        sessionId: 'archived',
        workspaceId: worktreeId,
        hostId: 'local',
        projectKey: worktreeId,
        projectName: 'Canvas folder',
        title: 'Archived session',
        path: '/work/canvas',
        closedAt: FIXED_AT,
        isStructuredChat: true
      }
    ]
  ])
  useAppStore.setState({
    folderWorkspaces: [
      {
        id: folderId,
        projectGroupId: '',
        name: 'Canvas folder',
        folderPath: '/work/canvas',
        linkedTask: null,
        comment: '',
        isArchived: false,
        isUnread: false,
        isPinned: false,
        sortOrder: 0,
        lastActivityAt: FIXED_AT,
        createdAt: 100,
        updatedAt: 100
      }
    ],
    unifiedTabsByWorktree: { [worktreeId]: [sessionTab] }
  })
  setCanvasOpen(true)
  const observations: Observed[] = []
  const observe = (value: Observed) => {
    observations.push(value)
  }
  const last = () => observations.at(-1)!
  const opened = vi.fn()
  const tree = (sidebarOpen: boolean, enabled = true) => (
    <MinimalSidebarSharedOwnerProvider sidebarOpen={sidebarOpen} minimalSidebarEnabled={enabled}>
      {sidebarOpen && <MinimalSidebar onOpenTarget={opened} />}
      <div data-testid="workspace" />
      <Observe observe={observe} />
    </MinimalSidebarSharedOwnerProvider>
  )
  const view = render(tree(true))
  const workspace = view.getByTestId('workspace')
  const cache = last().owner?.controller.liveCache
  expect(cache).toBeDefined()
  expect(last().data?.allActiveRows.map(({ title }) => title)).toContain('Before collapse')
  expect(last().data?.settledRows.map(({ title }) => title)).toContain('Archived session')
  const click = view.getByText('Before collapse').closest('button')!
  fireEvent.click(click, { detail: 1 })
  expect(readGlobalCanvasVisibility().pendingFocusJump).toEqual({
    rowKey: 'session:local\u0000canvas-session'
  })
  expect(opened).not.toHaveBeenCalled()
  expect(useAppStore.getState().activeWorktreeId).toBeNull()

  view.rerender(tree(false))
  act(() => {
    useAppStore.setState({
      unifiedTabsByWorktree: { [worktreeId]: [{ ...sessionTab, label: 'After collapse' }] }
    })
  })
  expect(last().owner?.controller.liveCache).toBe(cache)
  expect(last().data?.allActiveRows.map(({ title }) => title)).toContain('After collapse')
  expect(last().data?.settledRows.map(({ title }) => title)).toContain('Archived session')
  view.rerender(tree(false, false))
  expect(view.getByTestId('workspace')).toBe(workspace)
  expect(last().owner).toBeNull()
  expect(last().data).toBeNull()
  expect(readGlobalCanvasVisibility().canvasOpen).toBe(false)
})

it('keeps_single_owner_alive_when_sidebar_collapsed_without_canvas_and_unmounts_in_classic', () => {
  setMinimalSidebarView('status')
  // Open the archive fold so AI Vault scanning would fire immediately if sidebarVisible were faked as true.
  toggleMinimalSidebarSectionFold('archive')
  const listSessions = vi.fn(() => Promise.resolve({ sessions: [], issues: [], scannedAt: '' }))
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      aiVault: { listSessions },
      ssh: { listTargets: vi.fn(() => Promise.resolve([])) }
    }
  })

  useAppStore.setState({
    folderWorkspaces: [
      {
        id: folderId,
        projectGroupId: '',
        name: 'Canvas folder',
        folderPath: '/work/canvas',
        linkedTask: null,
        comment: '',
        isArchived: false,
        isUnread: false,
        isPinned: false,
        sortOrder: 0,
        lastActivityAt: FIXED_AT,
        createdAt: 100,
        updatedAt: 100
      }
    ],
    unifiedTabsByWorktree: { [worktreeId]: [sessionTab] }
  })

  const observedStatus: ReturnType<typeof useMinimalSidebarTabStatus>[] = []
  const observations: Observed[] = []
  const observe = (value: Observed) => {
    observations.push(value)
  }
  const last = () => observations.at(-1)!

  function TabStatusProbe(): null {
    const status = useMinimalSidebarTabStatus({
      worktreeId,
      tabType: 'agent-session',
      unifiedTabId: sessionTab.id,
      entityId: sessionTab.entityId
    })
    useEffect(() => {
      observedStatus.push(status)
    }, [status])
    return null
  }

  const tree = (sidebarOpen: boolean, enabled = true) => (
    <MinimalSidebarSharedOwnerProvider sidebarOpen={sidebarOpen} minimalSidebarEnabled={enabled}>
      {sidebarOpen && <MinimalSidebar onOpenTarget={() => {}} />}
      <div data-testid="workspace" />
      <Observe observe={observe} />
      <TabStatusProbe />
    </MinimalSidebarSharedOwnerProvider>
  )

  // Cold start collapsed with canvas closed: single owner runs, publishes status, and never scans AI Vault.
  expect(readGlobalCanvasVisibility().canvasOpen).toBe(false)
  const view = render(tree(false, true))
  const workspace = view.getByTestId('workspace')
  const initialCache = last().owner?.controller.liveCache
  expect(initialCache).toBeDefined()
  expect(observedStatus.at(-1)).toBe('idle')
  expect(listSessions).not.toHaveBeenCalled()

  // Expanding then collapsing with Mod+B (canvas still closed) keeps the exact same owner alive.
  view.rerender(tree(true, true))
  expect(last().owner?.controller.liveCache).toBe(initialCache)
  listSessions.mockClear()

  view.rerender(tree(false, true))
  expect(last().owner?.controller.liveCache).toBe(initialCache)
  expect(readGlobalCanvasVisibility().canvasOpen).toBe(false)

  // Live updates while collapsed flow into the tab status index and lock done_unread against native auto-ack.
  const paneKey = chatPaneKey(sessionTab.entityId)
  act(() => {
    useAppStore.getState().setAgentStatus(
      paneKey,
      {
        state: 'working',
        agentType: 'codex',
        prompt: 'Running in background',
        mainAgent: { state: 'working', stateStartedAt: FIXED_AT - 500 }
      },
      'Working',
      { updatedAt: FIXED_AT - 500, stateStartedAt: FIXED_AT - 500 },
      { tabId: sessionTab.id, worktreeId },
      { structuredHostOwned: true, terminalResumeEligible: false }
    )
  })
  expect(observedStatus.at(-1)).toBe('working')

  act(() => {
    useAppStore.getState().setAgentStatus(
      paneKey,
      {
        state: 'done',
        agentType: 'codex',
        prompt: 'Finished while collapsed',
        mainAgent: { state: 'done', stateStartedAt: FIXED_AT, outcome: 'success' }
      },
      'Done',
      { updatedAt: FIXED_AT, stateStartedAt: FIXED_AT },
      { tabId: sessionTab.id, worktreeId },
      { structuredHostOwned: true, terminalResumeEligible: false }
    )
    useAppStore.setState({
      unreadAgentCompletionPanes: {},
      acknowledgedAgentsByPaneKey: { [paneKey]: FIXED_AT }
    })
  })
  expect(observedStatus.at(-1)).toBe('done_unread')
  expect(listSessions).not.toHaveBeenCalled()

  // Opening and closing Global Canvas while collapsed keeps the sole owner intact.
  act(() => setCanvasOpen(true))
  expect(last().owner?.controller.liveCache).toBe(initialCache)
  act(() => closeCanvas())
  expect(last().owner?.controller.liveCache).toBe(initialCache)
  expect(observedStatus.at(-1)).toBe('done_unread')

  // Switching to classic mode unmounts RunningOwner immediately and resets tab status to null.
  view.rerender(tree(false, false))
  expect(view.getByTestId('workspace')).toBe(workspace)
  expect(last().owner).toBeNull()
  expect(last().data).toBeNull()
  expect(observedStatus.at(-1)).toBeNull()
})
