import type { StructuredTab } from '@/components/native-chat/session/status/structured-agent-session-tabs'
import { makeStructuredChatTab } from '@/store/slices/tabs/tab-group.test-fixture'
import { isStructuredTab } from '../../../../shared/agent-session/view/structured-agent-session-tab'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

export function makeRemoteStructuredTab(
  chatId: string,
  worktreeId: string,
  executionHostId: ExecutionHostId
): StructuredTab {
  const tab = makeStructuredChatTab({
    id: `tab-${chatId}`,
    entityId: chatId,
    worktreeId,
    executionHostId,
    agentSessionAgent: 'claude',
    label: 'Claude'
  })
  if (!isStructuredTab(tab)) {
    throw new Error('fixture is not a structured chat tab')
  }
  return tab
}

export function chat(overrides: Partial<BotChatTreeChat> = {}): BotChatTreeChat {
  return {
    chatId: 'chat-1',
    title: 'Topic',
    origin: 'side',
    live: 'idle',
    lastActiveAt: 1_000,
    unread: false,
    closed: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...overrides
  }
}
