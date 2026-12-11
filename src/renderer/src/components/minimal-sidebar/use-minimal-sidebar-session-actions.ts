import { useCallback } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import {
  useDeleteOrcaChat,
  type OrcaChatDeleteTarget
} from '@/lib/agent-session/chat-deletion/orca-chat-delete'
import { createWorkspaceTabCloseCommands } from '@/lib/workspace/tabs/close/workspace-tab-close-commands'
import { renameStructuredChatTab } from '@/runtime/native-chat/naming/structured-chat-rename'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { botTarget } from '@/lib/bot-hosts'
import { botChatOffersDelete } from '../../../../shared/bots/bot-chat-tree'
import {
  folderWorkspaceKey,
  parseWorkspaceKey
} from '../../../../shared/workspace/identity/workspace-scope'
import { forgetMinimalSidebarSession } from './minimal-sidebar-prefs'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
import type { MinimalSidebarRow } from './minimal-sidebar-types'
import { deleteTerminalAiVaultRecord } from './minimal-sidebar-vault-history'
import { requestConfirmedWorktreeDelete } from './use-minimal-sidebar-project-actions'

function formatError(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() ? error.message : fallback
}

export function useMinimalSidebarSessionActions(input: {
  readonly onMarkSessionDeleted: (sessionKey: string) => void
  readonly promptRename: (
    title: string,
    label: string,
    currentValue: string
  ) => Promise<string | null>
}) {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const deleteOrcaChat = useDeleteOrcaChat()
  const { onMarkSessionDeleted, promptRename } = input

  // Enforce confirmation even when the global `skipDeleteChatConfirm` preference is enabled (B2).
  const confirmAndDeleteOrcaChat = useCallback(
    async (target: OrcaChatDeleteTarget): Promise<boolean> => {
      if (useAppStore.getState().settings?.skipDeleteChatConfirm) {
        const confirmed = await confirm({
          title: t('minimalSidebar.deleteSessionTitle', 'Delete this session?'),
          description: t(
            'minimalSidebar.deleteSessionIrreversibleDescription',
            'Permanently deletes this conversation and its history. This cannot be undone.'
          ),
          confirmLabel: t('minimalSidebar.deleteConfirm', 'Delete'),
          confirmVariant: 'destructive'
        })
        if (!confirmed) {
          return false
        }
      }
      return deleteOrcaChat(target)
    },
    [confirm, deleteOrcaChat, t]
  )

  const handleRenameSession = useCallback(
    async (row: MinimalSidebarRow) => {
      const nextName = await promptRename(
        t('minimalSidebar.renameSessionTitle', 'Rename session'),
        t('minimalSidebar.renameSessionLabel', 'Session name'),
        row.title
      )
      if (!nextName || nextName === row.title) {
        return
      }
      const state = useAppStore.getState()
      const { target } = row
      if (target.kind === 'session') {
        const tab = (state.unifiedTabsByWorktree[target.worktreeId] ?? []).find(
          (entry) => entry.id === target.tabId
        )
        if (!tab) {
          return
        }
        if (target.isStructuredChat) {
          await renameStructuredChatTab(useAppStore.getState, tab, nextName, undefined, () => {
            useAppStore.getState().setTabCustomLabel(tab.id, nextName)
            return true
          })
        } else {
          state.setTabCustomLabel(tab.id, nextName)
        }
        return
      }
      if (target.kind === 'chat') {
        const homeId = folderWorkspaceKey(target.bot.folderWorkspaceId)
        const openTab = (state.unifiedTabsByWorktree[homeId] ?? []).find(
          (entry) => entry.contentType === 'agent-session' && entry.entityId === target.chat.chatId
        )
        if (openTab) {
          await renameStructuredChatTab(useAppStore.getState, openTab, nextName, undefined, () => {
            useAppStore.getState().setTabCustomLabel(openTab.id, nextName)
            return true
          })
          return
        }
        try {
          await callRuntimeRpc(botTarget(target.bot), 'agentSession.rename', {
            sessionId: target.chat.chatId,
            name: nextName
          })
        } catch (error) {
          toast.error(formatError(error, t('minimalSidebar.renameFailed', 'Rename failed')))
        }
      }
    },
    [promptRename, t]
  )

  const handleTogglePinSession = useCallback((row: MinimalSidebarRow) => {
    if (row.target.kind !== 'session') {
      return
    }
    const state = useAppStore.getState()
    if (row.isPinned) {
      state.unpinTab(row.target.tabId)
    } else {
      state.pinTab(row.target.tabId)
    }
  }, [])

  const handleCloseSessionTab = useCallback((row: MinimalSidebarRow) => {
    if (row.target.kind !== 'session') {
      return
    }
    // Reuse Orca's native tab-close command so busy chat & running terminal confirmations match the top tab bar (B3).
    const groupTabs = useAppStore.getState().unifiedTabsByWorktree[row.target.worktreeId] ?? []
    createWorkspaceTabCloseCommands({ worktreeId: row.target.worktreeId, groupTabs }).closeItem(
      row.target.tabId
    )
  }, [])

  const handleDeleteSession = useCallback(
    async (row: MinimalSidebarRow) => {
      const settlementKey = minimalSidebarRowSettlementKey(row)
      const { target } = row
      if (target.kind === 'session') {
        if (target.isStructuredChat && target.sessionId) {
          const closedKey = `session:${row.hostId}\u0000${target.sessionId}`
          const deleted = await confirmAndDeleteOrcaChat({
            hostId: row.hostId,
            sessionId: target.sessionId
          })
          if (deleted) {
            onMarkSessionDeleted(closedKey)
            useAppStore.getState().closeUnifiedTab(target.tabId)
            forgetMinimalSidebarSession(settlementKey, closedKey)
          }
          return
        }
        const confirmed = await confirm({
          title: t('minimalSidebar.deleteSessionTitle', 'Delete this session?'),
          description: t(
            'minimalSidebar.deleteSessionDescription',
            'Closes and removes this session.'
          ),
          confirmLabel: t('minimalSidebar.deleteConfirm', 'Delete'),
          confirmVariant: 'destructive'
        })
        if (!confirmed) {
          return
        }
        const closedKey = target.sessionId ? `session:${row.hostId}\u0000${target.sessionId}` : null
        if (target.sessionId) {
          const deletedVault = await deleteTerminalAiVaultRecord({
            sessionId: target.sessionId,
            hostId: row.hostId,
            path: row.path,
            agent: target.agent
          })
          if (!deletedVault) {
            toast.error(t('minimalSidebar.deleteSessionFailed', "Couldn't delete the session"))
            return
          }
        }
        if (closedKey) {
          onMarkSessionDeleted(closedKey)
        }
        useAppStore.getState().closeUnifiedTab(target.tabId)
        forgetMinimalSidebarSession(settlementKey, closedKey ?? undefined)
        return
      }
      if (target.kind === 'closed_session') {
        const closedKey = `session:${target.hostId}\u0000${target.sessionId}`
        if (target.isStructuredChat === false) {
          const confirmed = await confirm({
            title: t('minimalSidebar.deleteSessionTitle', 'Delete this session?'),
            description: t(
              'minimalSidebar.deleteSessionIrreversibleDescription',
              'Permanently deletes this conversation and its history. This cannot be undone.'
            ),
            confirmLabel: t('minimalSidebar.deleteConfirm', 'Delete'),
            confirmVariant: 'destructive'
          })
          if (!confirmed) {
            return
          }
          const deletedVault = await deleteTerminalAiVaultRecord({
            sessionId: target.sessionId,
            hostId: target.hostId,
            path: target.cwd ?? row.path,
            agent: target.agent,
            filePath: target.filePath,
            hostPairingRevision: target.hostPairingRevision
          })
          if (!deletedVault) {
            toast.error(t('minimalSidebar.deleteSessionFailed', "Couldn't delete the session"))
            return
          }
          onMarkSessionDeleted(closedKey)
          forgetMinimalSidebarSession(settlementKey, closedKey)
          return
        }
        const deleted = await confirmAndDeleteOrcaChat({
          hostId: target.hostId,
          sessionId: target.sessionId,
          ...(target.hostPairingRevision !== undefined
            ? { pairingRevision: target.hostPairingRevision }
            : {})
        })
        if (deleted) {
          onMarkSessionDeleted(closedKey)
          forgetMinimalSidebarSession(settlementKey, closedKey)
        }
        return
      }
      if (target.kind === 'chat' && botChatOffersDelete(target.chat)) {
        const deleted = await confirmAndDeleteOrcaChat({
          hostId: target.bot.hostId,
          sessionId: target.chat.chatId
        })
        if (deleted) {
          forgetMinimalSidebarSession(settlementKey)
        }
      }
    },
    [confirm, confirmAndDeleteOrcaChat, onMarkSessionDeleted, t]
  )

  const handleDeleteSessionBranch = useCallback((row: MinimalSidebarRow) => {
    if (
      row.target.kind === 'session' &&
      parseWorkspaceKey(row.target.worktreeId)?.type !== 'folder' &&
      row.target.worktree &&
      !row.target.worktree.isMainWorktree
    ) {
      requestConfirmedWorktreeDelete(row.target.worktree, row.hostId)
    }
  }, [])

  return {
    handleRenameSession,
    handleTogglePinSession,
    handleCloseSessionTab,
    handleDeleteSession,
    handleDeleteSessionBranch
  }
}
