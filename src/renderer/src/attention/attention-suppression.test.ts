import { expect, it } from 'vitest'
import { useAppStore } from '@/store/index'
import { setCanvasOpen } from '@/components/global-canvas/core/global-canvas-visibility-store'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../shared/workspace/identity/floating-workspace-id'
import { chatPaneKey } from '../../../shared/agent-session/view/structured-agent-session-projection'
import type { Tab, TabGroup } from '../../../shared/workspace-layout/tab-groups/tab-types'
import { onScreenWorkspaceIds, resolveAutoAckTabTargets } from './agent-auto-ack-targets'
import { startOnScreenAttentionScan } from './on-screen-attention-scan'
import {
  registerAgentSubjectReadCapture,
  subscribeAgentSubjectReads
} from './agent-subject-read-actions'

function opened(worktreeId: string, id: string): { tab: Tab; group: TabGroup } {
  const groupId = `group-${id}`
  return {
    tab: {
      id,
      entityId: `session-${id}`,
      groupId,
      worktreeId,
      contentType: 'agent-session',
      agentSessionAgent: 'codex',
      label: id,
      customLabel: null,
      color: null,
      sortOrder: 0,
      createdAt: 0
    },
    group: { id: groupId, worktreeId, activeTabId: id, tabOrder: [id] }
  }
}

it('rescans both canvas edges and only emits seen for the floating panel while covered', () => {
  const floating = FLOATING_TERMINAL_WORKTREE_ID
  const main = opened('main-worktree', 'main-chat')
  const panel = opened(floating, 'floating-chat')
  useAppStore.setState({
    activeView: 'terminal',
    activeWorktreeId: 'main-worktree',
    floatingWorkspacePanelOpen: true,
    floatingWorkspaceEnabledForWindow: true,
    groupsByWorktree: { 'main-worktree': [main.group], [floating]: [panel.group] },
    unifiedTabsByWorktree: { 'main-worktree': [main.tab], [floating]: [panel.tab] }
  })
  const seen = new Set<string>()
  const unlisten = subscribeAgentSubjectReads((reads) => {
    for (const read of reads) {
      seen.add(read.subjectKey)
    }
  })
  const uncap = [main, panel].map(({ tab }) =>
    registerAgentSubjectReadCapture(chatPaneKey(tab.entityId), () => ({
      sessionId: tab.entityId,
      target: { kind: 'local' },
      observedCursor: { epoch: 'epoch', sequence: 10 },
      observationKey: 'test-observation'
    }))
  )
  const reports: string[][] = []
  const noOp = (): void => {}
  let rescan = noOp
  let input = noOp
  const stop = startOnScreenAttentionScan(useAppStore, {
    readDesktopAway: null,
    subscribeStructuredViews: () => noOp,
    subscribePresenceSignals: (read, onInput) => {
      rescan = read
      input = onInput
      return noOp
    },
    viewReporter: {
      update: (_state, workspaces) => reports.push([...workspaces]),
      renewPresence: noOp
    }
  })
  try {
    expect(reports.at(-1)).toEqual([floating, 'main-worktree'])
    seen.clear()
    setCanvasOpen(true)
    expect(reports.at(-1)).toEqual([floating])
    expect(resolveAutoAckTabTargets(useAppStore.getState()).map(({ tabId }) => tabId)).toEqual([
      'floating-chat'
    ])
    input()
    rescan()
    expect([...seen]).toEqual([chatPaneKey('session-floating-chat')])
    useAppStore.setState({ floatingWorkspacePanelOpen: false })
    expect(onScreenWorkspaceIds(useAppStore.getState())).toEqual([])
    expect(resolveAutoAckTabTargets(useAppStore.getState())).toEqual([])
    setCanvasOpen(false)
    expect(reports.at(-1)).toEqual(['main-worktree'])
    expect(seen.has(chatPaneKey('session-main-chat'))).toBe(true)
  } finally {
    stop()
    unlisten()
    for (const unregister of uncap) {
      unregister()
    }
    setCanvasOpen(false)
    useAppStore.setState(useAppStore.getInitialState(), true)
  }
})
