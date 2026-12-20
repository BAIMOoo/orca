import { useAppStore } from '@/store/index'
import { admitStructuredAgentSession } from '@/lib/agent-session/structured-agent-session-busy'
import { useRunningTerminalCloseConfirmStore } from '@/store/slices/tabs/closing/running-terminal-close-confirm'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'

export async function confirmMinimalSidebarChatClose(tab: Tab): Promise<boolean> {
  if (useAppStore.getState().settings?.skipCloseTerminalWithRunningProcessConfirm === true) {
    return true
  }
  let accepted = false
  await admitStructuredAgentSession(tab.worktreeId, tab, 'close', async (busy, attempt) => {
    const confirmed =
      !busy ||
      (await new Promise<boolean>((resolve) => {
        useRunningTerminalCloseConfirmStore.getState().requestRunningTerminalCloseConfirm({
          terminalTabId: createNonSecureContextUuid(),
          copyKind: 'chat-agent',
          onConfirm: () => resolve(true),
          onCancel: () => resolve(false)
        })
      }))
    accepted = confirmed && attempt.current()
  })
  return accepted
}
