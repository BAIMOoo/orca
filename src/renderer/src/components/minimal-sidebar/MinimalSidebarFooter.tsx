import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { UsageDashboardMinimalFooterButton } from '@/components/usage-dashboard/UsageDashboardTriggers'
import type { MinimalStatusCounts } from './minimal-sidebar-types'

export const MinimalSidebarFooter = React.memo(function MinimalSidebarFooter({
  counts,
  onExitToClassic
}: {
  counts: MinimalStatusCounts
  onExitToClassic: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="orca-ms-footer">
      <div
        className="orca-ms-footer-stats"
        aria-label={t('minimalSidebar.footerStatsLabel', 'Status summary')}
      >
        <span
          className="orca-ms-stat is-yellow"
          title={t('minimalSidebar.statusNeedsYou', 'Needs you')}
        >
          <span aria-hidden="true" className="orca-ms-stat-dot" />
          {counts.needsYou}
        </span>
        {counts.failed > 0 ? (
          <span className="orca-ms-stat is-red" title={t('minimalSidebar.statusFailed', 'Error')}>
            <span aria-hidden="true" className="orca-ms-stat-dot" />
            {counts.failed}
          </span>
        ) : null}
        <span className="orca-ms-stat is-blue" title={t('minimalSidebar.statusWorking', 'Working')}>
          <span aria-hidden="true" className="orca-ms-stat-dot" />
          {counts.working}
        </span>
        <span
          className="orca-ms-stat is-green"
          title={t('minimalSidebar.statusDoneUnread', 'Ready to settle')}
        >
          <span aria-hidden="true" className="orca-ms-stat-dot" />
          {counts.doneUnread}
        </span>
      </div>

      <div className="orca-ms-footer-actions">
        <UsageDashboardMinimalFooterButton />
        <button
          type="button"
          className="orca-ms-footer-btn"
          title={t('minimalSidebar.exitToClassicTooltip', 'Switch back to classic sidebar')}
          onClick={onExitToClassic}
        >
          {t('minimalSidebar.classicButton', 'Classic')}
        </button>
      </div>
    </div>
  )
})
