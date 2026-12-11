import React from 'react'
import { EyeOff, Pencil, Plug, RotateCcw, Settings, Trash2, Unplug } from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { MinimalSidebarDevice } from './minimal-sidebar-types'

export type MinimalSidebarDeviceMenuHandlers = {
  readonly hiddenDeviceCount: number
  readonly onRenameDevice: (device: MinimalSidebarDevice) => void
  readonly onResetDeviceAlias: (device: MinimalSidebarDevice) => void
  readonly onToggleDeviceConnection: (device: MinimalSidebarDevice) => void
  readonly onHideDevice: (device: MinimalSidebarDevice) => void
  readonly onRemoveDevice: (device: MinimalSidebarDevice) => void
  readonly onOpenHiddenDevices: () => void
  readonly onOpenRemoteSettings: () => void
}

export const MinimalSidebarDeviceMenu = React.memo(function MinimalSidebarDeviceMenu({
  device,
  handlers,
  children
}: {
  device: MinimalSidebarDevice
  handlers: MinimalSidebarDeviceMenuHandlers
  children: React.ReactElement
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        {device.kind === 'all' ? (
          <>
            <ContextMenuItem onSelect={handlers.onOpenHiddenDevices}>
              <EyeOff className="size-3.5" />
              {handlers.hiddenDeviceCount > 0
                ? t(
                    'minimalSidebar.manageHiddenDevicesCount',
                    'Manage hidden devices ({{count}})…',
                    {
                      count: handlers.hiddenDeviceCount
                    }
                  )
                : t('minimalSidebar.manageHiddenDevices', 'Manage hidden devices…')}
            </ContextMenuItem>
            <ContextMenuItem onSelect={handlers.onOpenRemoteSettings}>
              <Settings className="size-3.5" />
              {t('minimalSidebar.openRemoteDeviceSettings', 'Remote device settings…')}
            </ContextMenuItem>
          </>
        ) : null}

        {device.kind === 'local' ? (
          <>
            <ContextMenuItem onSelect={() => handlers.onRenameDevice(device)}>
              <Pencil className="size-3.5" />
              {t('minimalSidebar.rename', 'Rename…')}
            </ContextMenuItem>
            {device.hasAlias ? (
              <ContextMenuItem onSelect={() => handlers.onResetDeviceAlias(device)}>
                <RotateCcw className="size-3.5" />
                {t('minimalSidebar.resetDeviceName', 'Reset default name')}
              </ContextMenuItem>
            ) : null}
          </>
        ) : null}

        {device.kind === 'runtime' ? (
          <>
            <ContextMenuItem onSelect={() => handlers.onRenameDevice(device)}>
              <Pencil className="size-3.5" />
              {t('minimalSidebar.rename', 'Rename…')}
            </ContextMenuItem>
            {device.hasAlias ? (
              <ContextMenuItem onSelect={() => handlers.onResetDeviceAlias(device)}>
                <RotateCcw className="size-3.5" />
                {t('minimalSidebar.resetDeviceName', 'Reset default name')}
              </ContextMenuItem>
            ) : null}
            <ContextMenuItem onSelect={() => handlers.onToggleDeviceConnection(device)}>
              {device.online ? <Unplug className="size-3.5" /> : <Plug className="size-3.5" />}
              {device.online
                ? t('minimalSidebar.disconnectDevice', 'Disconnect')
                : t('minimalSidebar.reconnectDevice', 'Reconnect')}
            </ContextMenuItem>
            <ContextMenuItem onSelect={() => handlers.onHideDevice(device)}>
              <EyeOff className="size-3.5" />
              {t('minimalSidebar.hideDevice', 'Hide from bar')}
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem variant="destructive" onSelect={() => handlers.onRemoveDevice(device)}>
              <Trash2 className="size-3.5" />
              {t('minimalSidebar.unpairDevice', 'Unpair…')}
            </ContextMenuItem>
          </>
        ) : null}

        {device.kind === 'ssh' ? (
          device.targetRemoved ? (
            <>
              <ContextMenuItem onSelect={() => handlers.onHideDevice(device)}>
                <EyeOff className="size-3.5" />
                {t('minimalSidebar.hideDevice', 'Hide from bar')}
              </ContextMenuItem>
              <ContextMenuItem onSelect={handlers.onOpenRemoteSettings}>
                <Settings className="size-3.5" />
                {t('minimalSidebar.openRemoteDeviceSettings', 'Remote device settings…')}
              </ContextMenuItem>
            </>
          ) : (
            <>
              <ContextMenuItem onSelect={() => handlers.onRenameDevice(device)}>
                <Pencil className="size-3.5" />
                {t('minimalSidebar.rename', 'Rename…')}
              </ContextMenuItem>
              <ContextMenuItem onSelect={() => handlers.onToggleDeviceConnection(device)}>
                {device.online ? <Unplug className="size-3.5" /> : <Plug className="size-3.5" />}
                {device.online
                  ? t('minimalSidebar.disconnectDevice', 'Disconnect')
                  : t('minimalSidebar.connectDevice', 'Connect')}
              </ContextMenuItem>
              <ContextMenuItem onSelect={() => handlers.onHideDevice(device)}>
                <EyeOff className="size-3.5" />
                {t('minimalSidebar.hideDevice', 'Hide from bar')}
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem
                variant="destructive"
                onSelect={() => handlers.onRemoveDevice(device)}
              >
                <Trash2 className="size-3.5" />
                {t('minimalSidebar.deleteSshDevice', 'Delete host…')}
              </ContextMenuItem>
            </>
          )
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  )
})
