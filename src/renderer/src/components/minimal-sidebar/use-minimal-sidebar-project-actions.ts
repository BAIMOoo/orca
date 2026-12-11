import { useCallback } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { useTranslate } from '@/i18n/use-translate'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import { openWorktreePath } from '@/components/sidebar/workspace-actions/open/WorktreeOpenInMenu'
import {
  runWorktreeBatchDelete,
  runWorktreeDelete
} from '@/components/sidebar/workspace-actions/deletion/delete-worktree-flow'
import { resolveSshWorkspaceForget } from '@/components/sidebar/workspace-actions/deletion/ssh-workspace-forget-resolution'
import { deleteFolderWorkspaceUnlessUnsaved } from '@/components/sidebar/workspace-actions/deletion/folder-workspace-delete'
import { openHeaderCreateComposer } from '@/components/sidebar/worktree-list/rows/header-create-workspace-target'
import { resolveWorktreeOperationRouteForHost } from '@/lib/workspace/ownership/worktree-operation-route'
import {
  isRuntimeOwnedSshTargetId,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Worktree } from '../../../../shared/worktree/types'
import type { MinimalSidebarProject } from './minimal-sidebar-types'

function resolvePhysicalWorktreeHostId(
  worktree: Worktree,
  fallbackHostId: ExecutionHostId
): ExecutionHostId {
  return worktree.hostId && parseExecutionHostId(worktree.hostId)?.kind === 'ssh'
    ? worktree.hostId
    : fallbackHostId
}

/**
 * Deletes a single non-main Git worktree with mandatory confirmation (B2/B23/N3):
 * - True direct desktop SSH targets (never `runtime-ssh-*` Recipe VMs or paired-HUB SSH) route through
 *   `runWorktreeDelete`, which unconditionally opens `forget-ssh-workspace`.
 * - Local, paired runtime, and desktop Recipe VM (`runtime-ssh-*`) targets route through
 *   `runWorktreeBatchDelete(..., { forceConfirm: true })` so `skipDeleteWorktreeConfirm` can never bypass confirmation.
 */
export function requestConfirmedWorktreeDelete(
  worktree: Worktree,
  expectedHostId: ExecutionHostId
): void {
  if (worktree.isMainWorktree || parseWorkspaceKey(worktree.id)?.type === 'folder') {
    return
  }
  const physicalHostId = resolvePhysicalWorktreeHostId(worktree, expectedHostId)
  const state = useAppStore.getState()
  const parsedPhysical = parseExecutionHostId(physicalHostId)
  const resolvedRoute =
    state.repos && selectWorktreesByRepo(state)
      ? resolveWorktreeOperationRouteForHost(state, worktree.id, physicalHostId)
      : null
  const effectiveRoute = worktree.runtimeOwnerEnvironmentId
    ? {
        executionHostId: physicalHostId,
        runtimeEnvironmentId: worktree.runtimeOwnerEnvironmentId
      }
    : (resolvedRoute ??
      (parsedPhysical?.kind === 'ssh' && !isRuntimeOwnedSshTargetId(parsedPhysical.targetId)
        ? {
            executionHostId: physicalHostId,
            runtimeEnvironmentId: null,
            connectionId: parsedPhysical.targetId
          }
        : null))
  const sshResolution = isPairedWebClientWindow()
    ? { kind: 'not-ssh' as const }
    : resolveSshWorkspaceForget({
        route: effectiveRoute,
        sshTargetLabels: state.sshTargetLabels ?? new Map()
      })
  if (sshResolution.kind !== 'not-ssh') {
    runWorktreeDelete(worktree.id, {
      expectedHostId: physicalHostId,
      expectedInstanceId: worktree.instanceId
    })
    return
  }
  runWorktreeBatchDelete(
    [{ id: worktree.id, hostId: physicalHostId, instanceId: worktree.instanceId }],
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
        requestConfirmedWorktreeDelete(
          worktree,
          resolvePhysicalWorktreeHostId(worktree, project.hostId)
        )
        return
      }
      if (project.emptyChildWorktrees.length === 1) {
        const only = project.emptyChildWorktrees[0]!
        requestConfirmedWorktreeDelete(only, resolvePhysicalWorktreeHostId(only, project.hostId))
      } else if (project.emptyChildWorktrees.length > 1) {
        runWorktreeBatchDelete(
          project.emptyChildWorktrees.map((wt) => ({
            id: wt.id,
            hostId: resolvePhysicalWorktreeHostId(wt, project.hostId),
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
