import React from 'react'
import { Rows3 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { keepPaneFocusPressProps } from '@/lib/overlay-interaction/focus-keeping-press'
import { toggleMinimalSidebarEnabled, useMinimalSidebarEnabled } from './minimal-sidebar-prefs'

export function MinimalSidebarTitlebarToggle({
  onEnsureSidebarOpen
}: {
  onEnsureSidebarOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const minimalSidebarEnabled = useMinimalSidebarEnabled()

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className={
            minimalSidebarEnabled
              ? 'sidebar-toggle sidebar-toggle-compact text-foreground'
              : 'sidebar-toggle sidebar-toggle-compact'
          }
          aria-pressed={minimalSidebarEnabled}
          aria-label={t('minimalSidebar.titlebarToggleLabel', 'Toggle minimal sidebar')}
          onClick={() => {
            const enabling = !minimalSidebarEnabled
            toggleMinimalSidebarEnabled()
            if (enabling) {
              onEnsureSidebarOpen()
            }
          }}
          {...keepPaneFocusPressProps}
        >
          <Rows3 size={14} />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        {minimalSidebarEnabled
          ? t('minimalSidebar.titlebarSwitchClassic', 'Switch to classic sidebar')
          : t('minimalSidebar.titlebarSwitchMinimal', 'Switch to minimal sidebar')}
      </TooltipContent>
    </Tooltip>
  )
}
