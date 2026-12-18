import React, { useState } from 'react'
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

type FrozenNoticeSnapshot = {
  readonly key: string
  readonly notices: readonly UsageDashboardNotice[]
  readonly pendingHostLabels: readonly string[]
}

function buildNoticeSnapshotKey(
  notices: readonly UsageDashboardNotice[],
  pendingHostLabels: readonly string[]
): string {
  const pendingKey = pendingHostLabels.join('\0')
  const noticesKey = notices
    .map((notice) => `${notice.kind}|${notice.hostId}|${notice.hostLabel}|${notice.detail ?? ''}`)
    .join('\0')
  return `${pendingKey}::${noticesKey}`
}

export const UsageDashboardNoticeList = React.memo(function UsageDashboardNoticeList({
  notices,
  pendingHostLabels,
  onRetryHost
}: UsageDashboardNoticeListProps): React.JSX.Element {
  const t = useTranslate()
  const hasNotices = notices.length > 0 || pendingHostLabels.length > 0
  const payloadKey = hasNotices ? buildNoticeSnapshotKey(notices, pendingHostLabels) : ''
  const [frozen, setFrozen] = useState<FrozenNoticeSnapshot>(() => ({
    key: payloadKey,
    notices,
    pendingHostLabels
  }))

  if (hasNotices && frozen.key !== payloadKey) {
    setFrozen({ key: payloadKey, notices, pendingHostLabels })
  }

  const displayNotices = hasNotices ? notices : frozen.notices
  const displayPendingHosts = hasNotices ? pendingHostLabels : frozen.pendingHostLabels

  return (
    <ForkCollapse open={hasNotices}>
      <div
        className="orca-ud-notice-list"
        role={hasNotices ? 'status' : undefined}
        data-testid={hasNotices ? 'usage-notice-list' : 'usage-notice-list-exiting'}
      >
        {displayPendingHosts.length > 0 ? (
          <div
            className="orca-ud-notice orca-fm-fade-up"
            data-testid={hasNotices ? 'usage-pending-hosts-notice' : undefined}
          >
            <span className="inline-flex items-center gap-2">
              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
              <span>
                {t('usageDashboard.noticePendingHosts', 'Still loading {{hosts}}…', {
                  hosts: displayPendingHosts.join(', ')
                })}
              </span>
            </span>
          </div>
        ) : null}
        {displayNotices.map((notice) => {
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
                  data-testid={hasNotices ? `usage-retry-host-${notice.hostId}` : undefined}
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
