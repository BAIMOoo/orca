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
  setMinimalSidebarView
} from './minimal-sidebar-prefs'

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
