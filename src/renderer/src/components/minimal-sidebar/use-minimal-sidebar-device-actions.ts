import { useCallback } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { getIndexedAllWorktrees } from '@/store/slices/worktrees/listing/worktree-catalog-index'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import { resolveSshHostRemoval } from '@/components/sidebar/host-lifecycle/ssh-host-remove-resolution'
import { deleteFolderWorkspaceUnlessUnsaved } from '@/components/sidebar/workspace-actions/deletion/folder-workspace-delete'
import { refusesManagedSshHostRemoval } from '@/components/settings/ssh/targets/SshManagedHostRemoveDialog'
import { getFolderWorkspaceHostId } from '../../../../shared/folder-workspaces/folder-workspace-host-id'
import {
  toSshExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import {
  clearMinimalSidebarDeviceAlias,
  hideMinimalSidebarDevice,
  setMinimalSidebarDeviceAlias,
  unhideMinimalSidebarDevice
} from './minimal-sidebar-prefs'
import type { MinimalSidebarSshRemoveRequest } from './use-minimal-sidebar-keyboard'
import type { MinimalSidebarDevice } from './minimal-sidebar-types'

function formatError(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() ? error.message : fallback
}

export function useMinimalSidebarDeviceActions(input: {
  readonly hidePeekImmediate: () => void
  readonly onOpenNewBotDialog: () => void
  readonly onOpenHiddenDevicesDialog: () => void
  readonly onOpenSshRemoveDialog: (request: MinimalSidebarSshRemoveRequest) => void
  readonly onOpenManagedSshRemoveDialog: (label: string) => void
  readonly promptRename: (
    title: string,
    label: string,
    currentValue: string
  ) => Promise<string | null>
}) {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const {
    hidePeekImmediate,
    onOpenNewBotDialog,
    onOpenHiddenDevicesDialog,
    onOpenSshRemoveDialog,
    onOpenManagedSshRemoveDialog,
    promptRename
  } = input

  const handleOpenAddProject = useCallback(() => {
    hidePeekImmediate()
    useAppStore.getState().openModal('add-repo')
  }, [hidePeekImmediate])

  const handleOpenNewWorkspace = useCallback(() => {
    hidePeekImmediate()
    useAppStore.getState().openModal('new-workspace-composer', { telemetrySource: 'sidebar' })
  }, [hidePeekImmediate])

  const handleOpenNewBot = useCallback(() => {
    hidePeekImmediate()
    onOpenNewBotDialog()
  }, [hidePeekImmediate, onOpenNewBotDialog])

  const handleRenameDevice = useCallback(
    async (device: MinimalSidebarDevice) => {
      if (device.kind === 'all' || device.id === 'all') {
        return
      }
      const nextName = await promptRename(
        t('minimalSidebar.deviceRenameTitle', 'Rename device'),
        t('minimalSidebar.deviceRenameLabel', 'Display name'),
        device.label
      )
      if (!nextName || nextName === device.label) {
        return
      }
      if (device.kind === 'ssh' && device.sshTargetId) {
        try {
          await window.api.ssh.updateTarget({
            id: device.sshTargetId,
            updates: { label: nextName }
          })
          const state = useAppStore.getState()
          const nextLabels = new Map(state.sshTargetLabels)
          nextLabels.set(device.sshTargetId, nextName)
          state.setSshTargetLabels(nextLabels)
        } catch (error) {
          toast.error(formatError(error, t('minimalSidebar.deviceRenameFailed', 'Rename failed')))
        }
        return
      }
      setMinimalSidebarDeviceAlias(device.id, nextName)
    },
    [promptRename, t]
  )

  const handleResetDeviceAlias = useCallback((device: MinimalSidebarDevice) => {
    if (device.id !== 'all' && (device.kind === 'local' || device.kind === 'runtime')) {
      clearMinimalSidebarDeviceAlias(device.id)
    }
  }, [])

  const handleToggleDeviceConnection = useCallback(
    async (device: MinimalSidebarDevice) => {
      try {
        if (device.kind === 'runtime' && device.runtimeEnvironmentId) {
          const selector = device.runtimeEnvironmentId
          await (device.online
            ? window.api.runtimeEnvironments.disconnect({ selector })
            : window.api.runtimeEnvironments.connect({ selector }))
          await useAppStore.getState().readRuntimeHostStatusSnapshots()
        } else if (device.kind === 'ssh' && device.sshTargetId) {
          const targetId = device.sshTargetId
          await (device.online
            ? window.api.ssh.disconnect({ targetId })
            : window.api.ssh.connect({ targetId }))
        }
      } catch (error) {
        toast.error(
          formatError(error, t('minimalSidebar.deviceConnectionFailed', 'Connection update failed'))
        )
      }
    },
    [t]
  )

  const handleHideDevice = useCallback((device: MinimalSidebarDevice) => {
    if (device.id !== 'all' && (device.kind === 'runtime' || device.kind === 'ssh')) {
      hideMinimalSidebarDevice(device.id)
    }
  }, [])

  const handleUnhideDevice = useCallback((hostId: ExecutionHostId) => {
    unhideMinimalSidebarDevice(hostId)
  }, [])

  const handleRemoveDevice = useCallback(
    async (device: MinimalSidebarDevice) => {
      if (device.kind === 'runtime' && device.runtimeEnvironmentId) {
        const confirmed = await confirm({
          title: t('minimalSidebar.unpairDeviceTitle', 'Unpair {{name}}?', { name: device.label }),
          description: t(
            'minimalSidebar.unpairDeviceDescription',
            'This removes the paired Orca connection from this computer. You can pair it again later.'
          ),
          confirmLabel: t('minimalSidebar.unpairDeviceConfirm', 'Unpair'),
          confirmVariant: 'destructive'
        })
        if (!confirmed) {
          return
        }
        try {
          await window.api.runtimeEnvironments.remove({ selector: device.runtimeEnvironmentId })
        } catch (error) {
          toast.error(formatError(error, t('minimalSidebar.deviceRemoveFailed', 'Removal failed')))
        }
        return
      }
      if (device.kind === 'ssh' && device.sshTargetId) {
        const state = useAppStore.getState()
        const worktreesByRepo = selectWorktreesByRepo(state)
        const resolution = resolveSshHostRemoval({
          targetId: device.sshTargetId,
          repos: state.repos ?? [],
          worktrees: worktreesByRepo ? getIndexedAllWorktrees(worktreesByRepo) : []
        })
        const sshHostId = toSshExecutionHostId(device.sshTargetId)
        const hostFolders = (selectFolderWorkspaces(state) ?? []).filter(
          (folder) =>
            !folder.isArchived &&
            getFolderWorkspaceHostId(folder, state.projectGroups ?? []) === sshHostId
        )
        const hasAssociatedWorkspaces = resolution.workspaceCount > 0 || hostFolders.length > 0
        try {
          const targets = (await window.api?.ssh?.listTargets?.()) ?? []
          const stored = targets.find((candidate) => candidate.id === device.sshTargetId)
          if (stored && refusesManagedSshHostRemoval(stored, hasAssociatedWorkspaces)) {
            onOpenManagedSshRemoveDialog(device.label)
            return
          }
        } catch {
          // Fall through to authoritative checkRemoveTarget below if listTargets is unavailable.
        }
        if (resolution.workspaceCount > 0 && hostFolders.length === 0) {
          // Use Orca's native workspace-aware HostRemoveDialog so associated repos/worktrees are cleaned up consistently (B21).
          onOpenSshRemoveDialog({ targetId: device.sshTargetId, label: device.label })
          return
        }
        if (hostFolders.length > 0) {
          try {
            await window.api.ssh.checkRemoveTarget({ id: device.sshTargetId })
          } catch (error) {
            toast.error(
              formatError(error, t('minimalSidebar.deviceRemoveFailed', 'Removal failed'))
            )
            return
          }
          // Confirm & clean up associated Folder Workspaces so deleting an SSH host never leaves orphaned folders or ghost pills (B21).
          const confirmed = await confirm({
            title: t('minimalSidebar.deleteSshTitle', 'Delete SSH host {{name}}?', {
              name: device.label
            }),
            description: t(
              'minimalSidebar.deleteSshWithFoldersDescription',
              'This SSH host has {{count}} associated folder project(s). Deleting it removes those folder projects from Orca (remote files are kept).',
              { count: hostFolders.length }
            ),
            confirmLabel: t('minimalSidebar.deleteConfirm', 'Delete'),
            confirmVariant: 'destructive'
          })
          if (!confirmed) {
            return
          }
          for (const folder of hostFolders) {
            const deletion = deleteFolderWorkspaceUnlessUnsaved(
              useAppStore.getState,
              folder.id,
              sshHostId
            )
            if (deletion === null || !(await deletion)) {
              return
            }
          }
          if (resolution.workspaceCount > 0) {
            onOpenSshRemoveDialog({ targetId: device.sshTargetId, label: device.label })
            return
          }
          try {
            await window.api.ssh.removeTarget({ id: device.sshTargetId })
          } catch (error) {
            toast.error(
              formatError(error, t('minimalSidebar.deviceRemoveFailed', 'Removal failed'))
            )
          }
          return
        }
        try {
          await window.api.ssh.checkRemoveTarget({ id: device.sshTargetId })
        } catch (error) {
          toast.error(formatError(error, t('minimalSidebar.deviceRemoveFailed', 'Removal failed')))
          return
        }
        const confirmed = await confirm({
          title: t('minimalSidebar.deleteSshTitle', 'Delete SSH host {{name}}?', {
            name: device.label
          }),
          description: t(
            'minimalSidebar.deleteSshDescription',
            'Removes this SSH host entry from Orca.'
          ),
          confirmLabel: t('minimalSidebar.deleteConfirm', 'Delete'),
          confirmVariant: 'destructive'
        })
        if (!confirmed) {
          return
        }
        try {
          await window.api.ssh.removeTarget({ id: device.sshTargetId })
        } catch (error) {
          toast.error(formatError(error, t('minimalSidebar.deviceRemoveFailed', 'Removal failed')))
        }
      }
    },
    [confirm, onOpenManagedSshRemoveDialog, onOpenSshRemoveDialog, t]
  )

  const handleOpenRemoteSettings = useCallback(() => {
    const state = useAppStore.getState()
    state.openSettingsTarget({ pane: 'servers', repoId: null })
    state.openSettingsPage()
  }, [])

  return {
    handleOpenAddProject,
    handleOpenNewWorkspace,
    handleOpenNewBot,
    handleOpenHiddenDevices: onOpenHiddenDevicesDialog,
    handleOpenRemoteSettings,
    handleRenameDevice,
    handleResetDeviceAlias,
    handleToggleDeviceConnection,
    handleHideDevice,
    handleUnhideDevice,
    handleRemoveDevice
  }
}
