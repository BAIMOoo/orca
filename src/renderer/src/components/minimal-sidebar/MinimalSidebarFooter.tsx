import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { MinimalStatusCounts } from './minimal-sidebar-types'

export const MinimalSidebarFooter = React.memo(function MinimalSidebarFooter({
  counts,
  showTempWorktrees,
  onToggleTempWorktrees,
  onExitToClassic
}: {
  counts: MinimalStatusCounts
  showTempWorktrees: boolean
  onToggleTempWorktrees: () => void
  onExitToClassic: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="orca-ms-footer">
      <div
        className="orca-ms-footer-stats"
        aria-label={t('minimalSidebar.footerStatsLabel', 'Status summary')}
      >
        {counts.failed > 0 ? (
          <span className="orca-ms-stat is-red">
            <span aria-hidden="true" className="orca-ms-stat-dot" />
            {counts.failed}
          </span>
        ) : null}
        <span className="orca-ms-stat is-yellow">
          <span aria-hidden="true" className="orca-ms-stat-dot" />
          {counts.needsYou}
        </span>
        <span className="orca-ms-stat is-green">
          <span aria-hidden="true" className="orca-ms-stat-dot" />
          {counts.doneUnread}
        </span>
        <span className="orca-ms-stat is-blue">
          <span aria-hidden="true" className="orca-ms-stat-dot" />
          {counts.working}
        </span>
      </div>

      <div className="orca-ms-footer-actions">
        <button
          type="button"
          aria-pressed={showTempWorktrees}
          className={cn('orca-ms-footer-btn', showTempWorktrees && 'is-on')}
          title={t(
            'minimalSidebar.toggleTempWorktreesTooltip',
            'Show or hide ended temporary workspaces'
          )}
          onClick={onToggleTempWorktrees}
        >
          {showTempWorktrees
            ? t('minimalSidebar.hideTempWorktrees', 'Hide workspaces')
            : t('minimalSidebar.showTempWorktrees', 'Workspaces')}
        </button>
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
