import React from 'react'
import { Loader2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { ForkCollapse } from '@/components/fork-motion'
import { Button } from '@/components/ui/button'
import type { UsageDashboardNotice } from './usage-dashboard-client'
import { formatUsageDashboardNotice } from './usage-dashboard-format'

export type UsageDashboardNoticeListProps = {
  readonly notices: readonly UsageDashboardNotice[]
  readonly pendingHostLabels: readonly string[]
  readonly onRetryHost: (hostId: string) => void
}

export const UsageDashboardNoticeList = React.memo(function UsageDashboardNoticeList({
  notices,
  pendingHostLabels,
  onRetryHost
}: UsageDashboardNoticeListProps): React.JSX.Element {
  const t = useTranslate()
  const hasNotices = notices.length > 0 || pendingHostLabels.length > 0
  return (
    <ForkCollapse open={hasNotices}>
      <div className="orca-ud-notice-list" role="status">
        {pendingHostLabels.length > 0 ? (
          <div className="orca-ud-notice orca-fm-fade-up" data-testid="usage-pending-hosts-notice">
            <span className="inline-flex items-center gap-2">
              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
              <span>
                {t('usageDashboard.noticePendingHosts', 'Still loading {{hosts}}…', {
                  hosts: pendingHostLabels.join(', ')
                })}
              </span>
            </span>
          </div>
        ) : null}
        {notices.map((notice) => {
          const isError =
            notice.kind === 'host-failed' ||
            notice.kind === 'legacy-partial-failed' ||
            notice.kind === 'legacy-refresh-failed'
          return (
            <div
              key={`${notice.kind}::${notice.hostId}`}
              className={
                isError
                  ? 'orca-ud-notice orca-ud-notice-error orca-fm-fade-up'
                  : 'orca-ud-notice orca-fm-fade-up'
              }
            >
              <span>{formatUsageDashboardNotice(notice, t)}</span>
              {isError ? (
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="xs"
                  data-testid={`usage-retry-host-${notice.hostId}`}
                  onClick={() => onRetryHost(notice.hostId)}
                >
                  {t('usageDashboard.retryAction', 'Retry')}
                </Button>
              ) : null}
            </div>
          )
        })}
      </div>
    </ForkCollapse>
  )
})
