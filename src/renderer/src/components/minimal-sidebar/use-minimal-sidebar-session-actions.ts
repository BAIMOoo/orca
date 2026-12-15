import { useCallback } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { readBots } from '@/lib/bot-catalog'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import {
  useDeleteOrcaChat,
  type OrcaChatDeleteTarget
} from '@/lib/agent-session/chat-deletion/orca-chat-delete'
import { createWorkspaceTabCloseCommands } from '@/lib/workspace/tabs/close/workspace-tab-close-commands'
import { botChatOffersDelete } from '../../../../shared/bots/bot-chat-tree'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { forgetMinimalSidebarSession } from './minimal-sidebar-prefs'
import {
  isStructuredSessionBlockedFromRegenerate,
  minimalSidebarRowToRegenerateSource,
  regenerateChatTitle,
  resolveRegenerateTitleTarget
} from './minimal-sidebar-regenerate-title'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
import {
  closeMinimalSidebarTerminalSessionPane,
  isPinnedRuntimePairingStillValid,
  pinRuntimePairingRevision,
  renameMinimalSidebarSessionTarget
} from './minimal-sidebar-terminal-pane-close'
import type { MinimalSidebarRow } from './minimal-sidebar-types'
import { deleteTerminalAiVaultRecord } from './minimal-sidebar-vault-history'
import { requestConfirmedWorktreeDelete } from './use-minimal-sidebar-project-actions'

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

  const confirmDestructiveSession = useCallback(
    async (
      description: string,
      pinned?: ReturnType<typeof pinRuntimePairingRevision>,
      enforcePinned = false
    ): Promise<boolean> => {
      const confirmed = await confirm({
        title: t('minimalSidebar.deleteSessionTitle', 'Delete this session?'),
        description,
        confirmLabel: t('minimalSidebar.deleteConfirm', 'Delete'),
        confirmVariant: 'destructive'
      })
      if (!confirmed) {
        return false
      }
      if (
        pinned &&
        (enforcePinned || pinned.revision !== undefined) &&
        !isPinnedRuntimePairingStillValid(pinned)
      ) {
        toast.error(
          t(
            'minimalSidebar.deleteHostChanged',
            'The connected device changed before deletion was confirmed.'
          )
        )
        return false
      }
      return true
    },
    [confirm, t]
  )

  // Pin pairing revision BEFORE confirmation so a re-pair while the modal is open cannot redirect deletion (B2/N6).
  const confirmAndDeleteOrcaChat = useCallback(
    async (target: OrcaChatDeleteTarget): Promise<boolean> => {
      const pinned = pinRuntimePairingRevision(target.hostId, target.pairingRevision)
      if (pinned.environmentId && pinned.revision === undefined) {
        toast.error(t('minimalSidebar.deleteSessionFailed', "Couldn't delete the session"))
        return false
      }
      if (useAppStore.getState().settings?.skipDeleteChatConfirm) {
        const ok = await confirmDestructiveSession(
          t(
            'minimalSidebar.deleteSessionIrreversibleDescription',
            'Permanently deletes this conversation and its history. This cannot be undone.'
          ),
          pinned,
          true
        )
        if (!ok) {
          return false
        }
      }
      return deleteOrcaChat({
        ...target,
        ...(pinned.revision !== undefined ? { pairingRevision: pinned.revision } : {})
      })
    },
    [confirmDestructiveSession, deleteOrcaChat, t]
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
      await renameMinimalSidebarSessionTarget(
        row,
        nextName,
        t('minimalSidebar.renameFailed', 'Rename failed')
      )
    },
    [promptRename, t]
  )

  const handleRegenerateSessionTitle = useCallback(
    async (row: MinimalSidebarRow): Promise<boolean> => {
      const resolved = resolveRegenerateTitleTarget(
        minimalSidebarRowToRegenerateSource(row),
        useAppStore.getState(),
        readBots()
      )
      if (
        !resolved ||
        isStructuredSessionBlockedFromRegenerate(
          resolved.target,
          resolved.sessionId,
          resolved.sharedViewer
        )
      ) {
        return false
      }
      return regenerateChatTitle(resolved.target, resolved.sessionId, t)
    },
    [t]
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
        const pinned = pinRuntimePairingRevision(row.hostId)
        const ok = await confirmDestructiveSession(
          t('minimalSidebar.deleteSessionDescription', 'Closes and removes this session.'),
          pinned
        )
        if (!ok) {
          return
        }
        const vaultLookupId = target.providerSessionId?.trim() || target.sessionId
        const closedKey = target.sessionId ? `session:${row.hostId}\u0000${target.sessionId}` : null
        const providerClosedKey = target.providerSessionId?.trim()
          ? `session:${row.hostId}\u0000${target.providerSessionId.trim()}`
          : null
        if (vaultLookupId) {
          const deletedVault = await deleteTerminalAiVaultRecord({
            sessionId: target.sessionId ?? vaultLookupId,
            providerSessionId: target.providerSessionId,
            hostId: row.hostId,
            path: row.path,
            agent: target.agent,
            ...(pinned.revision !== undefined ? { hostPairingRevision: pinned.revision } : {})
          })
          if (!deletedVault) {
            toast.error(t('minimalSidebar.deleteSessionFailed', "Couldn't delete the session"))
            return
          }
        }
        if (closedKey) {
          onMarkSessionDeleted(closedKey)
        }
        if (providerClosedKey && providerClosedKey !== closedKey) {
          onMarkSessionDeleted(providerClosedKey)
        }
        closeMinimalSidebarTerminalSessionPane(target)
        forgetMinimalSidebarSession(settlementKey, providerClosedKey ?? closedKey ?? undefined)
        return
      }
      if (target.kind === 'closed_session') {
        const closedKey = `session:${target.hostId}\u0000${target.sessionId}`
        const providerClosedKey = target.providerSessionId
          ? `session:${target.hostId}\u0000${target.providerSessionId}`
          : null
        if (target.isStructuredChat === false) {
          const pinned = pinRuntimePairingRevision(target.hostId, target.hostPairingRevision)
          const ok = await confirmDestructiveSession(
            t(
              'minimalSidebar.deleteSessionIrreversibleDescription',
              'Permanently deletes this conversation and its history. This cannot be undone.'
            ),
            pinned
          )
          if (!ok) {
            return
          }
          const deletedVault = await deleteTerminalAiVaultRecord({
            sessionId: target.sessionId,
            providerSessionId: target.providerSessionId,
            hostId: target.hostId,
            path: target.cwd ?? row.path,
            agent: target.agent,
            filePath: target.filePath,
            ...(pinned.revision !== undefined ? { hostPairingRevision: pinned.revision } : {})
          })
          if (!deletedVault) {
            toast.error(t('minimalSidebar.deleteSessionFailed', "Couldn't delete the session"))
            return
          }
          onMarkSessionDeleted(closedKey)
          if (providerClosedKey && providerClosedKey !== closedKey) {
            onMarkSessionDeleted(providerClosedKey)
          }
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
    [confirmAndDeleteOrcaChat, confirmDestructiveSession, onMarkSessionDeleted, t]
  )

  const handleDeleteSessionBranch = useCallback((row: MinimalSidebarRow) => {
    if (
      row.target.kind === 'session' &&
      parseWorkspaceKey(row.target.worktreeId)?.type !== 'folder' &&
      row.target.worktree &&
      !row.target.worktree.isMainWorktree
    ) {
      // Use the worktree's physical host rather than the display scope host so paired-HUB SSH branches resolve (N3).
      requestConfirmedWorktreeDelete(
        row.target.worktree,
        row.target.worktree.hostId ?? row.target.hostId
      )
    }
  }, [])

  return {
    handleRenameSession,
    handleRegenerateSessionTitle,
    handleTogglePinSession,
    handleCloseSessionTab,
    handleDeleteSession,
    handleDeleteSessionBranch
  }
}
