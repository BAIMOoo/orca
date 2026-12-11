import React, { useMemo, useState } from 'react'
import { RotateCcw, Search, Settings } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { MinimalSidebarDeviceDescriptor } from './minimal-sidebar-types'

const MAX_VISIBLE_HIDDEN_ENTRIES = 50

export function MinimalSidebarHiddenDevicesDialog({
  open,
  hiddenDevices,
  onOpenChange,
  onUnhideDevice,
  onOpenRemoteSettings
}: {
  open: boolean
  hiddenDevices: readonly MinimalSidebarDeviceDescriptor[]
  onOpenChange: (nextOpen: boolean) => void
  onUnhideDevice: (hostId: ExecutionHostId) => void
  onOpenRemoteSettings: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [filterText, setFilterText] = useState('')
  const normalizedQuery = filterText.trim().toLowerCase()

  const filteredEntries = useMemo(() => {
    if (!normalizedQuery) {
      return hiddenDevices
    }
    return hiddenDevices.filter(
      (entry) =>
        entry.label.toLowerCase().includes(normalizedQuery) ||
        entry.fullName.toLowerCase().includes(normalizedQuery)
    )
  }, [hiddenDevices, normalizedQuery])

  const visibleEntries = filteredEntries.slice(0, MAX_VISIBLE_HIDDEN_ENTRIES)
  const overflowCount = Math.max(0, filteredEntries.length - visibleEntries.length)

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          setFilterText('')
        }
        onOpenChange(nextOpen)
      }}
    >
      <DialogContent size="list">
        <DialogHeader>
          <DialogTitle>{t('minimalSidebar.hiddenDevicesTitle', 'Hidden devices')}</DialogTitle>
          <DialogDescription>
            {t(
              'minimalSidebar.hiddenDevicesDescription',
              'Offline SSH config aliases with no projects are hidden automatically. Restore any device to pin it back in the bar.'
            )}
          </DialogDescription>
        </DialogHeader>

        {hiddenDevices.length > 0 ? (
          <div className="orca-ms-hidden-dev-search">
            <Search aria-hidden="true" className="size-3.5 text-muted-foreground" />
            <input
              type="text"
              value={filterText}
              className="orca-ms-hidden-dev-input"
              placeholder={t('minimalSidebar.filterHiddenDevices', 'Filter hidden devices…')}
              aria-label={t('minimalSidebar.filterHiddenDevices', 'Filter hidden devices…')}
              onChange={(event) => setFilterText(event.target.value)}
            />
          </div>
        ) : null}

        <div className="orca-ms-hidden-dev-list scrollbar-sleek">
          {visibleEntries.length > 0 ? (
            visibleEntries.map((entry) => (
              <div key={entry.id} className="orca-ms-hidden-dev-row">
                <div className="orca-ms-hidden-dev-meta">
                  <span className="orca-ms-hidden-dev-name">{entry.label}</span>
                  <span className="orca-ms-hidden-dev-reason">
                    {entry.hiddenReason === 'auto-ssh-config'
                      ? t(
                          'minimalSidebar.hiddenReasonAutoSsh',
                          'Auto-hidden · offline SSH config (0 projects)'
                        )
                      : t('minimalSidebar.hiddenReasonManual', 'Hidden manually')}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onUnhideDevice(entry.id)}
                >
                  <RotateCcw className="size-3" />
                  {t('minimalSidebar.restoreDevice', 'Show')}
                </Button>
              </div>
            ))
          ) : (
            <div className="orca-ms-empty">
              {t('minimalSidebar.noHiddenDevices', 'No hidden devices')}
            </div>
          )}
          {overflowCount > 0 ? (
            <div className="orca-ms-empty">
              {t('minimalSidebar.hiddenDevicesOverflow', '{{count}} more — refine filter to view', {
                count: overflowCount
              })}
            </div>
          ) : null}
        </div>

        <DialogFooter
          showCloseButton
          start={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                onOpenChange(false)
                onOpenRemoteSettings()
              }}
            >
              <Settings className="size-3.5" />
              {t('minimalSidebar.openRemoteDeviceSettings', 'Remote device settings…')}
            </Button>
          }
        />
      </DialogContent>
    </Dialog>
  )
}
