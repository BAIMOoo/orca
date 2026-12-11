import { useCallback } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useDeleteOrcaChat } from '@/lib/agent-session/chat-deletion/orca-chat-delete'
import { renameStructuredChatTab } from '@/runtime/native-chat/naming/structured-chat-rename'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { openWorktreePath } from '@/components/sidebar/workspace-actions/open/WorktreeOpenInMenu'
import {
  runWorktreeBatchDelete,
  runWorktreeDelete
} from '@/components/sidebar/workspace-actions/deletion/delete-worktree-flow'
import { deleteFolderWorkspaceUnlessUnsaved } from '@/components/sidebar/workspace-actions/deletion/folder-workspace-delete'
import { openHeaderCreateComposer } from '@/components/sidebar/worktree-list/rows/header-create-workspace-target'
import { botTarget } from '@/lib/bot-hosts'
import { botChatOffersDelete } from '../../../../shared/bots/bot-chat-tree'
import { parseExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Worktree } from '../../../../shared/worktree/types'
import { forgetMinimalSidebarSession } from './minimal-sidebar-prefs'
import { minimalSidebarRowSettlementKey } from './minimal-sidebar-row-classification'
import type { MinimalSidebarProject, MinimalSidebarRow } from './minimal-sidebar-types'

function formatError(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() ? error.message : fallback
}

export function useMinimalSidebarEntityActions(input: {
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

  const handleNewProjectWorktree = useCallback((project: MinimalSidebarProject) => {
    if (project.repo) {
      openHeaderCreateComposer(project.repo, { pinHost: true, hostLocalized: true })
      return
    }
    useAppStore.getState().openModal('new-workspace-composer', { telemetrySource: 'sidebar' })
  }, [])

  const handleOpenProjectDir = useCallback(
    async (project: MinimalSidebarProject, target: 'external-editor' | 'file-manager') => {
      const parsed = parseExecutionHostId(project.hostId)
      const firstApp = useAppStore.getState().settings?.openInApplications?.[0]
      await openWorktreePath({
        target,
        worktreePath: project.path,
        connectionId: parsed?.kind === 'ssh' ? parsed.targetId : null,
        runtimeEnvironmentId: parsed?.kind === 'runtime' ? parsed.environmentId : null,
        workspace: { workspaceId: project.primaryWorktreeId, hostId: project.hostId },
        ...(target === 'external-editor' && firstApp
          ? { openInApplicationId: firstApp.id, command: firstApp.command }
          : {})
      })
    },
    []
  )

  const handleCopyText = useCallback(
    (value: string) => {
      if (!value) {
        return
      }
      window.api?.ui?.writeClipboardText?.(value)
      toast.success(t('minimalSidebar.copied', 'Copied'))
    },
    [t]
  )

  const handleCleanupEmptyBranch = useCallback(
    (project: MinimalSidebarProject, worktree?: Worktree) => {
      if (worktree) {
        runWorktreeDelete(worktree.id, {
          expectedHostId: project.hostId,
          expectedInstanceId: worktree.instanceId
        })
        return
      }
      if (project.emptyChildWorktrees.length === 1) {
        const only = project.emptyChildWorktrees[0]!
        runWorktreeDelete(only.id, {
          expectedHostId: project.hostId,
          expectedInstanceId: only.instanceId
        })
      } else if (project.emptyChildWorktrees.length > 1) {
        runWorktreeBatchDelete(
          project.emptyChildWorktrees.map((wt) => ({
            id: wt.id,
            hostId: project.hostId,
            instanceId: wt.instanceId
          })),
          { forceConfirm: true }
        )
      }
    },
    []
  )

  const handleRemoveProject = useCallback(
    async (project: MinimalSidebarProject) => {
      const confirmed = await confirm({
        title: t('minimalSidebar.removeProjectTitle', 'Remove {{name}}?', { name: project.name }),
        description: t(
          'minimalSidebar.removeProjectDescription',
          'Removes this project from Orca. Files on disk are kept.'
        ),
        confirmLabel: t('minimalSidebar.removeConfirm', 'Remove'),
        confirmVariant: 'destructive'
      })
      if (!confirmed) {
        return
      }
      if (project.repo) {
        await useAppStore
          .getState()
          .removeProject(project.repo.id, { hostId: project.hostId, errorFeedback: 'toast' })
      } else if (project.folder) {
        await deleteFolderWorkspaceUnlessUnsaved(
          useAppStore.getState,
          project.folder.id,
          project.hostId
        )
      }
    },
    [confirm, t]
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
    if (row.target.kind === 'session') {
      useAppStore.getState().closeUnifiedTab(row.target.tabId)
    }
  }, [])

  const handleDeleteSession = useCallback(
    async (row: MinimalSidebarRow) => {
      const settlementKey = minimalSidebarRowSettlementKey(row)
      const { target } = row
      if (target.kind === 'session') {
        if (target.isStructuredChat && target.sessionId) {
          const closedKey = `session:${row.hostId}\u0000${target.sessionId}`
          const deleted = await deleteOrcaChat({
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
        if (confirmed) {
          useAppStore.getState().closeUnifiedTab(target.tabId)
          forgetMinimalSidebarSession(settlementKey)
        }
        return
      }
      if (target.kind === 'closed_session') {
        const closedKey = `session:${target.hostId}\u0000${target.sessionId}`
        const deleted = await deleteOrcaChat({
          hostId: target.hostId,
          sessionId: target.sessionId
        })
        if (deleted) {
          onMarkSessionDeleted(closedKey)
          forgetMinimalSidebarSession(settlementKey, closedKey)
        }
        return
      }
      if (target.kind === 'chat' && botChatOffersDelete(target.chat)) {
        const deleted = await deleteOrcaChat({
          hostId: target.bot.hostId,
          sessionId: target.chat.chatId
        })
        if (deleted) {
          forgetMinimalSidebarSession(settlementKey)
        }
      }
    },
    [confirm, deleteOrcaChat, onMarkSessionDeleted, t]
  )

  const handleDeleteSessionBranch = useCallback((row: MinimalSidebarRow) => {
    if (
      row.target.kind === 'session' &&
      row.target.worktree &&
      !row.target.worktree.isMainWorktree
    ) {
      runWorktreeDelete(row.target.worktree.id, {
        expectedHostId: row.hostId,
        expectedInstanceId: row.target.worktree.instanceId
      })
    }
  }, [])

  return {
    handleNewProjectWorktree,
    handleOpenProjectDir,
    handleCopyText,
    handleCleanupEmptyBranch,
    handleRemoveProject,
    handleRenameSession,
    handleTogglePinSession,
    handleCloseSessionTab,
    handleDeleteSession,
    handleDeleteSessionBranch
  }
}
