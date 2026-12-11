import { useCallback } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { openWorktreePath } from '@/components/sidebar/workspace-actions/open/WorktreeOpenInMenu'
import {
  runWorktreeBatchDelete,
  runWorktreeDelete
} from '@/components/sidebar/workspace-actions/deletion/delete-worktree-flow'
import { deleteFolderWorkspaceUnlessUnsaved } from '@/components/sidebar/workspace-actions/deletion/folder-workspace-delete'
import { openHeaderCreateComposer } from '@/components/sidebar/worktree-list/rows/header-create-workspace-target'
import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Worktree } from '../../../../shared/worktree/types'
import type { MinimalSidebarProject } from './minimal-sidebar-types'

/**
 * Deletes a single non-main Git worktree with mandatory confirmation (B2/B23):
 * - Direct desktop SSH targets route through `runWorktreeDelete` (unconditional `forget-ssh-workspace` modal).
 * - All other targets route through `runWorktreeBatchDelete(..., { forceConfirm: true })` so `skipDeleteWorktreeConfirm` can never bypass confirmation.
 */
export function requestConfirmedWorktreeDelete(
  worktree: Worktree,
  expectedHostId: ExecutionHostId
): void {
  if (worktree.isMainWorktree || parseWorkspaceKey(worktree.id)?.type === 'folder') {
    return
  }
  const isDirectDesktopSsh =
    !isPairedWebClientWindow() &&
    (parseExecutionHostId(expectedHostId)?.kind === 'ssh' ||
      (worktree.hostId ? parseExecutionHostId(worktree.hostId)?.kind === 'ssh' : false))
  if (isDirectDesktopSsh) {
    runWorktreeDelete(worktree.id, {
      expectedHostId,
      expectedInstanceId: worktree.instanceId
    })
    return
  }
  runWorktreeBatchDelete(
    [{ id: worktree.id, hostId: expectedHostId, instanceId: worktree.instanceId }],
    { forceConfirm: true }
  )
}

export function useMinimalSidebarProjectActions() {
  const t = useTranslate()
  const confirm = useConfirmationDialog()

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
        requestConfirmedWorktreeDelete(worktree, project.hostId)
        return
      }
      if (project.emptyChildWorktrees.length === 1) {
        requestConfirmedWorktreeDelete(project.emptyChildWorktrees[0]!, project.hostId)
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
      if (project.repo) {
        // Delegate repo removal to Orca's native RemoveFolderDialog so Recipe VM deletion warnings and unsaved-file notices are never bypassed (B1).
        useAppStore.getState().openModal('confirm-remove-folder', {
          repoId: project.repo.id,
          displayName: project.name,
          hostId: project.hostId
        })
        return
      }
      if (project.folder) {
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
        await deleteFolderWorkspaceUnlessUnsaved(
          useAppStore.getState,
          project.folder.id,
          project.hostId
        )
      }
    },
    [confirm, t]
  )

  return {
    handleNewProjectWorktree,
    handleOpenProjectDir,
    handleCopyText,
    handleCleanupEmptyBranch,
    handleRemoveProject
  }
}
