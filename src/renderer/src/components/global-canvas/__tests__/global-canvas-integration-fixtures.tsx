import { useEffect } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, vi, type Mock } from 'vitest'
import { AppWorkspaceShell } from '@/app-shell/AppWorkspaceShell'
import { useAppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import { useBotGroupRoomRead } from '@/components/bots/use-bot-group-room-read'
import { useFloatingWorkspacePanel } from '@/components/floating-terminal/workspace/use-floating-workspace-panel'
import { useMinimalSidebarSharedOwner } from '@/components/minimal-sidebar/MinimalSidebarSharedOwnerProvider'
import {
  resetMinimalSidebarPrefsForTest,
  setMinimalSidebarEnabled,
  setMinimalSidebarView
} from '@/components/minimal-sidebar/minimal-sidebar-prefs'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useGlobalKeybindings } from '@/hooks/app-commands/use-global-keybindings'
import { registerWorkspaceShortcutIpcBridge } from '@/hooks/app-commands/workspace-shortcut-ipc-bridge'
import { registerTabLifecycleIpcBridge } from '@/hooks/ipc-events/session-tabs/tab-lifecycle-ipc-bridge'
import { useAppStore } from '@/store'
import type * as runtimeRpc from '@/runtime/rpc/calls/runtime-rpc-call'
import type * as sidebarNavigation from '@/components/minimal-sidebar/minimal-sidebar-navigation'
import type * as workspaceTabCommands from '@/lib/workspace/tabs/workspace-tab-commands'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import type { GlobalCanvasNotesSave, GlobalCanvasNotesSnapshot } from '../core/global-canvas-types'
import { closeCanvas } from '../core/global-canvas-visibility-store'

type Probe =
  | 'mount'
  | 'unmount'
  | 'owner'
  | 'launchProject'
  | 'dispatchTab'
  | 'callRpc'
  | 'getMemo'
  | 'generateBrief'
  | 'poll'
  | 'stopResourceVisibility'

const mocks: Record<Probe, Mock> = vi.hoisted(() => ({
  mount: vi.fn(),
  unmount: vi.fn(),
  owner: vi.fn(),
  launchProject: vi.fn(),
  dispatchTab: vi.fn(),
  callRpc: vi.fn(),
  getMemo: vi.fn(),
  generateBrief: vi.fn(),
  poll: vi.fn(),
  stopResourceVisibility: vi.fn()
}))
export const probes = mocks

vi.mock('@/components/terminal/workbench/Terminal', () => ({
  default: function Terminal() {
    const owner = useMinimalSidebarSharedOwner()
    useBotGroupRoomRead('bot-room', true)
    useEffect(() => {
      mocks.owner(owner?.controller.liveCache ?? null)
    }, [owner])
    useEffect(() => {
      mocks.mount()
      return () => mocks.unmount()
    }, [])
    return <input aria-label="Underlying conversation" />
  }
}))

vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => async () => true
}))
vi.mock('@/components/right-sidebar/RightSidebar', () => ({ default: () => null }))
vi.mock('@/components/app-rail/AppRail', () => ({ AppRail: () => null }))
vi.mock('@/components/bots/discord/DiscordSetupMount', () => ({ DiscordSetupMount: () => null }))
vi.mock('@/components/bots/slack/SlackSetupMount', () => ({ SlackSetupMount: () => null }))
vi.mock('@/components/bots/github/GitHubInstallMount', () => ({ GitHubInstallMount: () => null }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (original) => ({
  ...(await original<typeof runtimeRpc>()),
  callRuntimeRpc: mocks.callRpc
}))
vi.mock('@/components/minimal-sidebar/minimal-sidebar-navigation', async (original) => ({
  ...(await original<typeof sidebarNavigation>()),
  launchNewProjectSession: (project: unknown, onAfterOpen: () => void) => {
    mocks.launchProject(project)
    onAfterOpen()
  }
}))
vi.mock('@/lib/workspace/tabs/workspace-tab-commands', async (original) => {
  const actual = await original<typeof workspaceTabCommands>()
  return {
    ...actual,
    dispatchWorkspaceTabCommand: (
      ...args: Parameters<typeof actual.dispatchWorkspaceTabCommand>
    ) => {
      mocks.dispatchTab(...args)
      return actual.dispatchWorkspaceTabCommand(...args)
    }
  }
})

export const worktreeId = folderWorkspaceKey('canvas-folder')
export const roomWorktreeId = folderWorkspaceKey('bot-room')
export const liveRowKey = 'session:local\u0000live-session'
export const archivedRowKey = 'session:local\u0000archived'
export const now = 1_800_000_000_000
export const liveTab: Tab = {
  id: 'live-tab',
  entityId: 'live-session',
  worktreeId,
  groupId: 'group',
  contentType: 'agent-session',
  agentSessionAgent: 'codex',
  label: 'Live conversation',
  customLabel: null,
  color: null,
  sortOrder: 0,
  createdAt: now
}

export function folder(id: string, name: string, isUnread = false) {
  return {
    id,
    name,
    projectGroupId: '',
    folderPath: `/work/${id}`,
    linkedTask: null,
    comment: '',
    isArchived: false,
    isUnread,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: now,
    createdAt: now,
    updatedAt: now
  }
}

export function setupApi() {
  let snapshot: GlobalCanvasNotesSnapshot = { version: 1, revision: 0, updatedAt: 0, notes: [] }
  const load = vi.fn(async () => structuredClone(snapshot))
  const save = vi.fn(async ({ upsert, deleteIds, expectedRevision }: GlobalCanvasNotesSave) => {
    if (expectedRevision !== snapshot.revision) {
      throw new Error('Global Canvas notes revision conflict.')
    }
    const notes = new Map(snapshot.notes.map((note) => [note.id, note]))
    for (const id of deleteIds ?? []) {
      notes.delete(id)
    }
    for (const note of upsert ?? []) {
      notes.set(note.id, note)
    }
    snapshot = { ...snapshot, revision: snapshot.revision + 1, notes: [...notes.values()] }
    return structuredClone(snapshot)
  })
  const ipc = new EventTarget()
  const ui = new Proxy(
    { set: async () => undefined },
    {
      get(target, method: string) {
        if (method === 'set') {
          return target.set
        }
        return (listener: (payload: unknown) => void) => {
          const dispatch = (event: Event): void => {
            if (event instanceof CustomEvent) {
              listener(event.detail)
            }
          }
          ipc.addEventListener(method, dispatch)
          return () => ipc.removeEventListener(method, dispatch)
        }
      }
    }
  )
  vi.stubGlobal('api', {
    ui,
    memory: {
      getSnapshot: probes.poll,
      resourceWindowVisible: async () => true,
      onResourceWindowVisibility: () => probes.stopResourceVisibility
    },
    globalCanvasNotes: { load, save },
    chatMargins: { getMemo: probes.getMemo, generateBrief: probes.generateBrief }
  })
  return {
    load,
    save,
    emitShortcut: (name: string, detail?: unknown) =>
      act(() => {
        ipc.dispatchEvent(new CustomEvent(name, { detail }))
      })
  }
}

function Harness() {
  const layout = useAppChromeLayout()
  const floatingWorkspace = useFloatingWorkspacePanel()
  useGlobalKeybindings({ layout, floatingWorkspace })
  useEffect(() => {
    const cleanups: (() => void)[] = []
    registerWorkspaceShortcutIpcBridge(cleanups)
    registerTabLifecycleIpcBridge(cleanups)
    return () => cleanups.forEach((unsubscribe) => unsubscribe())
  }, [])
  return (
    <TooltipProvider>
      <AppWorkspaceShell layout={layout} floatingWorkspace={floatingWorkspace} />
    </TooltipProvider>
  )
}

export function required<T extends HTMLElement = HTMLElement>(
  root: ParentNode,
  selector: string
): T {
  const node = root.querySelector<T>(selector)
  expect(node).not.toBeNull()
  return node!
}

export function card(root: ParentNode, rowKey: string): Element | undefined {
  return [...root.querySelectorAll('[data-session-card]')].find(
    (entry) => entry.getAttribute('data-session-card') === rowKey
  )
}

export function press(key: string, modifiers: KeyboardEventInit = {}): boolean {
  return fireEvent.keyDown(document.activeElement ?? document.body, { key, ...modifiers })
}

export async function renderShell() {
  const view = render(<Harness />)
  const conversation = await screen.findByRole('textbox', { name: 'Underlying conversation' })
  return { ...view, conversation }
}

export async function openCanvas() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Open Global Canvas' }))
    await vi.dynamicImportSettled()
  })
  await waitFor(() => expect(document.querySelector('[data-global-canvas-board]')).not.toBeNull())
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(Date, 'now').mockReturnValue(now)
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  probes.poll.mockResolvedValue(null)
  probes.getMemo.mockResolvedValue({ memo: null })
  probes.callRpc.mockImplementation(async (_target, method, params) => {
    if (method === 'bots.list') {
      return { bots: [] }
    }
    if (method !== 'agentSession.history') {
      return { nodes: [], edges: [] }
    }
    return {
      page: {
        sessionId: params.sessionId,
        epoch: 'test',
        items: [
          {
            itemId: 'reply-1',
            sequence: 1,
            observedAt: now,
            body: {
              kind: 'message',
              role: 'assistant',
              blocks: [{ type: 'text', text: 'Cached conversation reply' }]
            }
          }
        ]
      }
    }
  })
  setMinimalSidebarEnabled(true)
  setMinimalSidebarView('status')
  useAppStore.setState({
    activeView: 'terminal',
    sidebarOpen: true,
    activeWorktreeId: worktreeId,
    activeWorkspaceExecutionHostId: 'local',
    folderWorkspaces: [folder('canvas-folder', 'Canvas folder'), folder('bot-room', 'Bot room')],
    activeGroupIdByWorktree: { [worktreeId]: 'group' },
    groupsByWorktree: {
      [worktreeId]: [{ id: 'group', worktreeId, activeTabId: liveTab.id, tabOrder: [liveTab.id] }]
    },
    unifiedTabsByWorktree: { [worktreeId]: [liveTab] }
  })
})

afterEach(() => {
  cleanup()
  closeCanvas()
  window.localStorage.clear()
  resetMinimalSidebarPrefsForTest()
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
