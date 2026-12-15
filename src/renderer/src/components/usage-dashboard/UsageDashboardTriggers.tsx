import React from 'react'
import { BarChart3 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { keepPaneFocusPressProps } from '@/lib/overlay-interaction/focus-keeping-press'
import { getUsageDashboardShortcutLabel } from './UsageDashboardModalHost'
import { useUsageDashboardStore } from './usage-dashboard-store'

/** Compact footer button placed next to Classic in MinimalSidebarFooter. */
export const UsageDashboardMinimalFooterButton = React.memo(
  function UsageDashboardMinimalFooterButton(): React.JSX.Element {
    const t = useTranslate()
    const open = useUsageDashboardStore((s) => s.open)
    const shortcutLabel = getUsageDashboardShortcutLabel()

    return (
      <button
        type="button"
        className={
          open
            ? 'orca-ms-footer-btn inline-flex items-center gap-1 is-on'
            : 'orca-ms-footer-btn inline-flex items-center gap-1'
        }
        aria-pressed={open}
        title={t('usageDashboard.openTooltipWithShortcut', 'Usage dashboard ({{shortcut}})', {
          shortcut: shortcutLabel
        })}
        onClick={() => useUsageDashboardStore.getState().openDashboard()}
      >
        <BarChart3 size={12} aria-hidden="true" />
        <span>{t('usageDashboard.footerButtonLabel', 'Usage')}</span>
      </button>
    )
  }
)

/** Titlebar icon button usable in both minimal and classic sidebar modes. */
export const UsageDashboardTitlebarButton = React.memo(
  function UsageDashboardTitlebarButton(): React.JSX.Element {
    const t = useTranslate()
    const open = useUsageDashboardStore((s) => s.open)
    const shortcutLabel = getUsageDashboardShortcutLabel()

    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className={
              open
                ? 'sidebar-toggle sidebar-toggle-compact text-foreground'
                : 'sidebar-toggle sidebar-toggle-compact'
            }
            aria-pressed={open}
            aria-label={t('usageDashboard.titlebarButtonAria', 'Open usage dashboard')}
            onClick={() => useUsageDashboardStore.getState().toggleDashboard()}
            {...keepPaneFocusPressProps}
          >
            <BarChart3 size={14} />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          {t('usageDashboard.openTooltipWithShortcut', 'Usage dashboard ({{shortcut}})', {
            shortcut: shortcutLabel
          })}
        </TooltipContent>
      </Tooltip>
    )
  }
)
