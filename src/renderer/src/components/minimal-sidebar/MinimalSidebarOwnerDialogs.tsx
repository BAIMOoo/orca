import { LazyNewBotDialog } from '@/components/bots/lazy-bot-dialogs'
import { BotTeamShareDialogHost } from '@/components/bots/team-share/BotTeamShareDialogHost'
import { HostRemoveDialog } from '@/components/sidebar/host-lifecycle/HostRemoveDialog'
import { SshManagedHostRemoveDialog } from '@/components/settings/ssh/targets/SshManagedHostRemoveDialog'
import { toSshExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { MinimalSidebarHiddenDevicesDialog } from './MinimalSidebarHiddenDevicesDialog'
import type { useMinimalSidebarController } from './use-minimal-sidebar-controller'

export function MinimalSidebarOwnerDialogs({
  controller: ctrl
}: {
  controller: ReturnType<typeof useMinimalSidebarController>
}): React.JSX.Element {
  const { menuActions } = ctrl
  return (
    <>
      {ctrl.newBotOpen ? (
        <LazyNewBotDialog open onOpenChange={(next) => ctrl.setNewBotOpen(next)} />
      ) : null}
      <MinimalSidebarHiddenDevicesDialog
        open={ctrl.hiddenDevicesOpen}
        hiddenDevices={ctrl.hiddenDevices}
        onOpenChange={ctrl.setHiddenDevicesOpen}
        onUnhideDevice={menuActions.handleUnhideDevice}
        onOpenRemoteSettings={menuActions.handleOpenRemoteSettings}
      />
      {ctrl.sharingBot ? (
        <BotTeamShareDialogHost bot={ctrl.sharingBot} onClose={() => ctrl.setSharingBot(null)} />
      ) : null}
      <SshManagedHostRemoveDialog
        label={ctrl.managedSshRemoveLabel}
        onClose={() => ctrl.setManagedSshRemoveLabel(null)}
      />
      {ctrl.sshRemoveTarget ? (
        <HostRemoveDialog
          open
          onOpenChange={(open) => {
            if (!open) {
              ctrl.setSshRemoveTarget(null)
            }
          }}
          hostId={toSshExecutionHostId(ctrl.sshRemoveTarget.targetId)}
          label={ctrl.sshRemoveTarget.label}
          target={{ kind: 'ssh', targetId: ctrl.sshRemoveTarget.targetId }}
        />
      ) : null}
    </>
  )
}
