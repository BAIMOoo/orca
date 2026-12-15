// @vitest-environment happy-dom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { shortcutPlatform } from '@/app-shell/chrome/app-window-chrome'
import { startOnScreenAttentionScan } from '@/attention/on-screen-attention-scan'
import { registerAgentSubjectReadCapture } from '@/attention/agent-subject-read-actions'
import {
  recordMinimalSidebarClosedSessions,
  setMinimalSidebarEnabled
} from '@/components/minimal-sidebar/minimal-sidebar-prefs'
import { useAppStore } from '@/store'
import { TOGGLE_QUICK_COMMANDS_MENU_EVENT } from '@/lib/terminal/quick-commands/quick-commands-menu-events'
import { chatPaneKey } from '../../../../../shared/agent-session/view/structured-agent-session-projection'
import { createGlobalCanvasLayoutStore } from '../core/global-canvas-layout-store'
import { readGlobalCanvasVisibility } from '../core/global-canvas-visibility-store'
import {
  archivedRowKey,
  card,
  folder,
  liveRowKey,
  liveTab,
  now,
  openCanvas,
  press,
  probes,
  renderShell,
  required,
  roomWorktreeId,
  setupApi,
  worktreeId
} from './global-canvas-integration-fixtures'

it('gc-2a-overlay-preserve keeps one mounted workbench and restores conversation focus on Escape', async () => {
  setupApi()
  const { container, conversation } = await renderShell()
  const workbench = required(container, '[data-terminal-workbench-container]')
  conversation.focus()
  await openCanvas()
  expect(useAppStore.getState().activeView).toBe('terminal')
  expect(workbench.inert).toBe(true)
  expect(workbench.contains(conversation)).toBe(true)
  expect(probes.unmount).not.toHaveBeenCalled()
  press('Escape')
  expect(workbench.inert).toBe(false)
  expect(document.activeElement).toBe(conversation)
  expect(probes.mount).toHaveBeenCalledTimes(1)
  expect(useAppStore.getState().activeView).toBe('terminal')
})

it('blocks workbench chords and forwarded tab shortcuts while the workbench is covered', async () => {
  const { emitShortcut } = setupApi()
  const nextTab = { ...liveTab, id: 'second-tab', entityId: 'second-session' }
  const group = useAppStore.getState().groupsByWorktree[worktreeId][0]
  useAppStore.setState({
    groupsByWorktree: { [worktreeId]: [{ ...group, tabOrder: [liveTab.id, nextTab.id] }] },
    unifiedTabsByWorktree: { [worktreeId]: [liveTab, nextTab] }
  })
  const quickCommands = vi.fn()
  window.addEventListener(TOGGLE_QUICK_COMMANDS_MENU_EVENT, quickCommands)
  const activeTabId = () => useAppStore.getState().groupsByWorktree[worktreeId][0].activeTabId
  try {
    await renderShell()
    await openCanvas()
    const mod = shortcutPlatform === 'darwin' ? { metaKey: true } : { ctrlKey: true }
    expect(press('w', { code: 'KeyW', ...mod })).toBe(false)
    emitShortcut('onJumpToTabIndex', 1)
    emitShortcut('onSwitchRecentTab')
    emitShortcut('onCloseActiveTab')
    emitShortcut('onToggleQuickCommandsMenu')
    expect(activeTabId()).toBe(liveTab.id)
    expect(probes.dispatchTab).not.toHaveBeenCalled()
    expect(quickCommands).not.toHaveBeenCalled()
    press('Escape')
    emitShortcut('onJumpToTabIndex', 1)
    expect(activeTabId()).toBe(nextTab.id)
    emitShortcut('onSwitchRecentTab')
    emitShortcut('onToggleQuickCommandsMenu')
    expect(probes.dispatchTab).toHaveBeenCalledWith({ type: 'previous-recent' })
    expect(quickCommands).toHaveBeenCalledTimes(1)
  } finally {
    window.removeEventListener(TOGGLE_QUICK_COMMANDS_MENU_EVENT, quickCommands)
  }
})

it('gc-2a-bot-room-ack-block suppresses both main and room reads until the overlay closes', async () => {
  setupApi()
  const read = vi.fn()
  useAppStore.setState({ readOnScreenAttention: read })
  const capture = registerAgentSubjectReadCapture(chatPaneKey('live-session'), () => ({
    sessionId: 'live-session',
    target: { kind: 'local' },
    observedCursor: { epoch: 'test', sequence: 1 },
    observationKey: 'test'
  }))
  const noop = () => {}
  const presence = { input: noop }
  const stop = startOnScreenAttentionScan(useAppStore, {
    readDesktopAway: null,
    subscribeStructuredViews: () => noop,
    subscribePresenceSignals: (_check, onInput) => {
      presence.input = onInput
      return noop
    },
    viewReporter: { update: noop, renewPresence: noop }
  })
  try {
    await renderShell()
    await openCanvas()
    read.mockClear()
    act(() => {
      useAppStore.setState({
        folderWorkspaces: [
          folder('canvas-folder', 'Canvas folder', true),
          folder('bot-room', 'Bot room', true)
        ]
      })
      presence.input()
    })
    expect(read).not.toHaveBeenCalled()
    press('Escape')
    expect(read.mock.calls.flatMap(([args]) => args.workspaceIds)).toContain(roomWorktreeId)
    expect(read.mock.calls.flatMap(([args]) => args.workspaceIds)).toContain(worktreeId)
    expect(read.mock.calls.flatMap(([args]) => args.targets)).toEqual(
      expect.arrayContaining([expect.objectContaining({ tabId: liveTab.id })])
    )
  } finally {
    stop()
    capture()
  }
})

it('gc-2a-modb-fullscreen preserves the owner, board and live cards after sidebar collapse', async () => {
  setupApi()
  const { container } = await renderShell()
  await openCanvas()
  const board = required(container, '[data-global-canvas-board]')
  const owner = probes.owner.mock.lastCall?.[0]
  expect(owner).toBeDefined()
  expect(card(board, liveRowKey)).toBeDefined()
  press('b', {
    code: 'KeyB',
    ...(shortcutPlatform === 'darwin' ? { metaKey: true } : { ctrlKey: true })
  })
  expect(useAppStore.getState().sidebarOpen).toBe(false)
  expect(probes.owner.mock.lastCall?.[0]).toBe(owner)
  expect(required(container, '[data-global-canvas-board]')).toBe(board)
  expect(card(board, liveRowKey)).toBeDefined()
})

it('gc-2a-classic-teardown removes the titlebar control, owner and resource listener', async () => {
  setupApi()
  const { container } = await renderShell()
  await openCanvas()
  await waitFor(() => expect(probes.poll).toHaveBeenCalled())
  act(() => setMinimalSidebarEnabled(false))
  expect(container.querySelector('[data-global-canvas-toggle]')).toBeNull()
  expect(container.querySelector('[data-global-canvas-overlay]')).toBeNull()
  expect(readGlobalCanvasVisibility().canvasOpen).toBe(false)
  expect(probes.owner.mock.lastCall?.[0]).toBeNull()
  expect(probes.stopResourceVisibility).toHaveBeenCalledTimes(1)
})

it('gc-2a-focus-jump-and-peek reveals settled and tucked cards without AI, reads or navigation', async () => {
  setupApi()
  const read = vi.fn()
  const originalTab = {
    ...liveTab,
    id: 'original-tab',
    entityId: 'original-session',
    label: 'Original conversation'
  }
  const group = useAppStore.getState().groupsByWorktree[worktreeId][0]
  useAppStore.setState({
    readOnScreenAttention: read,
    groupsByWorktree: {
      [worktreeId]: [
        { ...group, activeTabId: originalTab.id, tabOrder: [liveTab.id, originalTab.id] }
      ]
    },
    unifiedTabsByWorktree: { [worktreeId]: [liveTab, originalTab] }
  })
  recordMinimalSidebarClosedSessions([
    [
      archivedRowKey,
      {
        sessionId: 'archived',
        workspaceId: worktreeId,
        hostId: 'local',
        projectKey: worktreeId,
        projectName: 'Canvas folder',
        title: 'Archived conversation',
        path: '/work/canvas-folder',
        closedAt: now,
        isStructuredChat: true
      }
    ]
  ])
  const layout = createGlobalCanvasLayoutStore()
  layout.setTuckedInTray(liveRowKey, true)
  layout.flush()
  const { container } = await renderShell()
  await openCanvas()
  const board = required(container, '[data-global-canvas-board]')
  const sidebar = within(required(container, '[data-app-left-column]'))
  vi.spyOn(required(board, '[data-canvas-stage]'), 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1000, 700)
  )
  const world = required(board, '[data-canvas-world]')
  const initialTransform = world.style.transform
  expect(card(board, archivedRowKey)).toBeUndefined()
  expect(card(board, liveRowKey)).toBeUndefined()
  fireEvent.click(sidebar.getByRole('button', { name: /^Settled/ }))
  const archive = sidebar.getByText('Archived conversation').closest('button')!
  const live = sidebar.getByText('Live conversation').closest('button')!
  fireEvent.click(archive, { detail: 1 })
  await within(board).findByText('Cached conversation reply')
  await waitFor(() => expect(world.style.transform).not.toBe(initialTransform))
  expect(card(board, archivedRowKey)?.hasAttribute('data-focus-ping')).toBe(true)
  expect(
    within(board).getByRole('button', { name: 'Include settled' }).getAttribute('aria-pressed')
  ).toBe('true')
  fireEvent.click(live, { detail: 1 })
  await waitFor(() => expect(card(board, liveRowKey)?.hasAttribute('data-focus-ping')).toBe(true))
  expect(required(board, '[data-quick-peek-drawer]').getAttribute('data-quick-peek-drawer')).toBe(
    liveRowKey
  )
  expect(readGlobalCanvasVisibility().pendingFocusJump).toBeNull()
  expect(probes.generateBrief).not.toHaveBeenCalled()
  expect(probes.getMemo).toHaveBeenCalledWith({ executionHostId: 'local', sessionId: 'archived' })
  expect(
    probes.callRpc.mock.calls.filter(([, method]) => method === 'agentSession.history')
  ).toHaveLength(2)
  expect(read).not.toHaveBeenCalled()
  expect(useAppStore.getState().groupsByWorktree[worktreeId][0].activeTabId).toBe(originalTab.id)
  press('Escape', { isComposing: true })
  expect(board.querySelector('[data-quick-peek-drawer]')).not.toBeNull()
  press('Escape')
  expect(board.querySelector('[data-quick-peek-drawer]')).toBeNull()
  expect(readGlobalCanvasVisibility().canvasOpen).toBe(true)
  fireEvent.click(live, { detail: 2 })
  expect(readGlobalCanvasVisibility().canvasOpen).toBe(false)
  expect(useAppStore.getState().activeWorktreeId).toBe(worktreeId)
  expect(useAppStore.getState().groupsByWorktree[worktreeId][0].activeTabId).toBe(liveTab.id)
})

it('closes the overlay when a secondary sidebar action opens a project conversation', async () => {
  setupApi()
  await renderShell()
  await openCanvas()
  fireEvent.click(screen.getByRole('button', { name: 'New chat in Canvas folder' }))
  expect(probes.launchProject).toHaveBeenCalledWith(
    expect.objectContaining({ primaryWorktreeId: worktreeId })
  )
  expect(readGlobalCanvasVisibility().canvasOpen).toBe(false)
})

it('gc-2a-notes-flush-and-stop-poll saves an immediate edit at close and reloads it', async () => {
  const { load, save } = setupApi()
  const { container } = await renderShell()
  await openCanvas()
  await waitFor(() => expect(probes.poll).toHaveBeenCalled())
  fireEvent.click(required(container, '[data-add-note-btn]'))
  fireEvent.change(required(container, '[data-note-textarea]'), {
    target: { value: 'Keep this edit' }
  })
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Return to conversation' }))
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedRevision: 0,
        upsert: [expect.objectContaining({ text: 'Keep this edit' })]
      })
    )
  )
  const polls = probes.poll.mock.calls.length
  vi.useFakeTimers()
  await act(() => vi.advanceTimersByTimeAsync(4_001))
  expect(probes.poll).toHaveBeenCalledTimes(polls)
  vi.useRealTimers()
  await openCanvas()
  await waitFor(() => expect(load).toHaveBeenCalledTimes(2))
  expect(required<HTMLTextAreaElement>(container, '[data-note-textarea]').value).toBe(
    'Keep this edit'
  )
})

it('B1_Mod_C_and_Mod_Shift_V_not_prevented_in_note_textarea_and_text_selection', async () => {
  setupApi()
  const { container } = await renderShell()
  await openCanvas()
  expect(readGlobalCanvasVisibility().canvasOpen).toBe(true)
  const mod = shortcutPlatform === 'darwin' ? { metaKey: true } : { ctrlKey: true }
  const copy = { key: 'c', code: 'KeyC', ...mod }
  const pastePlainText = { key: 'V', code: 'KeyV', shiftKey: true, ...mod }

  fireEvent.click(required(container, '[data-add-note-btn]'))
  const note = required<HTMLTextAreaElement>(container, '[data-note-textarea]')
  fireEvent.change(note, { target: { value: 'Text to copy' } })
  note.focus()
  note.select()
  expect.soft(fireEvent.keyDown(note, copy)).toBe(true)
  expect.soft(fireEvent.keyDown(note, pastePlainText)).toBe(true)

  fireEvent.click(card(container, liveRowKey)!)
  const reply = await screen.findByText('Cached conversation reply')
  const range = document.createRange()
  range.selectNodeContents(reply)
  const selection = window.getSelection()!
  try {
    selection.removeAllRanges()
    selection.addRange(range)
    expect(selection.toString()).toBe('Cached conversation reply')
    expect.soft(fireEvent.keyDown(reply, copy)).toBe(true)
    expect.soft(fireEvent.keyDown(reply, pastePlainText)).toBe(true)
  } finally {
    selection.removeAllRanges()
  }
})

it('B1_covered_workbench_shortcuts_still_blocked_while_canvas_open', async () => {
  setupApi()
  const { container } = await renderShell()
  await openCanvas()
  expect(readGlobalCanvasVisibility().canvasOpen).toBe(true)
  const mod = shortcutPlatform === 'darwin' ? { metaKey: true } : { ctrlKey: true }
  const board = required(container, '[data-global-canvas-board]')
  expect(fireEvent.keyDown(board, { key: 'V', code: 'KeyV', shiftKey: true, ...mod })).toBe(false)

  fireEvent.click(required(board, '[data-add-note-btn]'))
  const note = required(board, '[data-note-textarea]')
  expect(fireEvent.keyDown(note, { key: 'w', code: 'KeyW', ...mod })).toBe(false)
})

it('B2_Ctrl_R_and_Alt_Left_prevented_on_non_editable_canvas_target', async () => {
  setupApi()
  const { container } = await renderShell()
  await openCanvas()
  expect(readGlobalCanvasVisibility().canvasOpen).toBe(true)
  const board = required(container, '[data-global-canvas-board]')
  const mod = shortcutPlatform === 'darwin' ? { metaKey: true } : { ctrlKey: true }
  const back = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ...(shortcutPlatform === 'darwin'
      ? { key: '[', code: 'BracketLeft', ...mod }
      : { key: 'ArrowLeft', code: 'ArrowLeft', altKey: true })
  })
  // Happy DOM reports ordinary Alt as AltGraph.
  const getModifierState = back.getModifierState.bind(back)
  vi.spyOn(back, 'getModifierState').mockImplementation(
    (modifier) => modifier !== 'AltGraph' && getModifierState(modifier)
  )
  expect.soft(fireEvent.keyDown(board, { key: 'r', code: 'KeyR', ...mod })).toBe(false)
  expect.soft(fireEvent(board, back)).toBe(false)
  expect.soft(fireEvent.keyDown(board, { key: 'c', code: 'KeyC', ...mod })).toBe(false)
})
