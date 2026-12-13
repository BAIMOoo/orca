import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import type { NotificationDispatchRequest } from '../../../../../shared/notifications/notification-settings-types'
import type { AgentCompletionStatusSnapshot } from '../agent-completion/agent-completion-coordinator-types'
import { dispatchTerminalNotification } from './dispatch-terminal-notification'

const delivered = vi.hoisted((): NotificationDispatchRequest[] => [])
vi.mock('@/attention/agent-attention-notification-delivery', () => ({
  deliverAgentAttentionNotification: (request: NotificationDispatchRequest) => {
    delivered.push(request)
  },
  readAgentAttentionNotificationSound: () => undefined
}))
vi.mock('./terminal-attention-surface', () => ({
  createTerminalAttentionSurface: () => ({
    hasLiveSession: () => true,
    admitSurface: () => ({ admitted: true, groupId: 'tab-1' }),
    isSurfaceViewed: () => false,
    isWorkspaceViewed: () => false,
    isWorkspaceActive: () => false,
    isWorkspaceMuted: () => false,
    resolveViewedSubjectKey: () => null
  })
}))

const NOW = 1_800_000_000_000

beforeEach(() => {
  delivered.length = 0
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})

afterEach(() => {
  vi.useRealTimers()
})

const paneKey = 'tab-1:11111111-1111-4111-8111-111111111111'
const approvalTitle = 'Claude Code - action required'
const doneSnapshot = (): AgentCompletionStatusSnapshot => ({
  state: 'done',
  agentType: 'claude',
  prompt: 'fix the parser',
  interrupted: true,
  stateStartedAt: NOW - 1_000
})

it.each([
  [approvalTitle, 'blocked', true],
  ['Claude Code', 'done', false]
] as const)(
  'uses the title %s over a cancelled hook row for %s with unread = %s',
  (terminalTitle, agentState, unread) => {
    const state = useAppStore.getState()
    useAppStore.setState({
      folderWorkspaces: [makeFolderWorkspace({ id: 'wt-1' })],
      unreadAgentCompletionPanes: {},
      workspaceUnreadRaisedByMarkers: {},
      updateFolderWorkspace: async () => true
    })
    try {
      dispatchTerminalNotification(folderWorkspaceKey('wt-1'), {
        source: 'agent-task-complete',
        paneKey,
        terminalTitle,
        agentStatusSnapshot: doneSnapshot()
      })

      expect(delivered).toHaveLength(1)
      expect(delivered[0]).toMatchObject({
        agentState,
        agentPrompt: 'fix the parser',
        agentTurnOutcome: 'cancellation'
      })
      expect(useAppStore.getState().folderWorkspaces[0]?.isUnread).toBe(unread)
    } finally {
      useAppStore.setState(state)
    }
  }
)

it('sends an approval title without a hook row as the title agent needing input', () => {
  dispatchTerminalNotification('wt-1', {
    source: 'agent-task-complete',
    paneKey,
    terminalTitle: approvalTitle
  })

  expect(delivered).toHaveLength(1)
  expect(delivered[0]).toMatchObject({ agentState: 'blocked', agentType: 'claude' })
})

it.each([
  ['cancellation', false],
  ['superseded', false],
  ['failure', true],
  ['success', true]
] as const)(
  'keeps an offscreen terminal notification for %s with unread = %s',
  (outcome, unread) => {
    const state = useAppStore.getState()
    const persisted: (boolean | undefined)[] = []
    useAppStore.setState({
      folderWorkspaces: [makeFolderWorkspace({ id: 'wt-1' })],
      unreadAgentCompletionPanes: {},
      workspaceUnreadRaisedByMarkers: {},
      updateFolderWorkspace: async (_id, updates) => {
        persisted.push(updates.isUnread)
        return true
      }
    })
    try {
      dispatchTerminalNotification(folderWorkspaceKey('wt-1'), {
        source: 'agent-task-complete',
        paneKey,
        terminalTitle: 'Claude Code',
        agentStatusSnapshot: {
          state: 'done',
          agentType: 'claude',
          prompt: 'fix the parser',
          stateStartedAt: NOW - 1_000,
          mainAgent: { state: 'done', outcome, stateStartedAt: NOW - 1_000 }
        }
      })

      expect(delivered).toHaveLength(1)
      expect(delivered[0]).toMatchObject({ agentState: 'done', agentTurnOutcome: outcome })
      expect(useAppStore.getState().folderWorkspaces[0]?.isUnread).toBe(unread)
      expect(persisted).toEqual(unread ? [true] : [])
    } finally {
      useAppStore.setState(state)
    }
  }
)

it('sends a bell under an approval title without an agent state', () => {
  dispatchTerminalNotification('wt-1', {
    source: 'terminal-bell',
    paneKey,
    terminalTitle: approvalTitle
  })

  expect(delivered).toHaveLength(1)
  expect(delivered[0]).not.toHaveProperty('agentState')
})
