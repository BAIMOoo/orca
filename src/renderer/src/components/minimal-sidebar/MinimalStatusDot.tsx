import React from 'react'
import { Check } from 'lucide-react'
import type { Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  conversationDisplayState,
  type MinimalSidebarTabDisplayStatus
} from './minimal-sidebar-tab-status'
import type { MinimalSidebarRow, MinimalSidebarStatus } from './minimal-sidebar-types'
import './minimal-sidebar.css'

export function statusDotClassName(status: MinimalSidebarStatus): string {
  switch (status) {
    case 'failed':
      return 'is-failed'
    case 'needs_you':
      return 'is-needs-you'
    case 'done_unread':
      return 'is-done-unread'
    case 'working':
      return 'is-working'
    case 'idle':
      return 'is-idle'
  }
}

export function minimalSidebarDisplayStatusLabel(
  status: MinimalSidebarTabDisplayStatus,
  t: Translate
): string {
  if (status === 'settled') {
    return t('minimalSidebar.statusSettled', 'Settled')
  }
  switch (status) {
    case 'needs_you':
      return t('minimalSidebar.statusNeedsYou', 'Needs you')
    case 'failed':
      return t('minimalSidebar.statusFailed', 'Error')
    case 'working':
      return t('minimalSidebar.statusWorking', 'Working')
    case 'done_unread':
      return t('minimalSidebar.statusDoneUnread', 'Done · unread')
    case 'idle':
      return t('minimalSidebar.statusIdle', 'Idle')
  }
}

export function formatMinimalTabAriaLabel(args: {
  readonly tabTitle: string
  readonly displayTitle: string
  readonly isFork: boolean
  readonly identityDetail?: string
  readonly status: MinimalSidebarTabDisplayStatus | null
  readonly t: Translate
}): string | undefined {
  if (args.status === null) {
    return args.identityDetail ? `${args.tabTitle}, ${args.identityDetail}` : undefined
  }
  const statusLabel = minimalSidebarDisplayStatusLabel(args.status, args.t)
  const title = args.isFork
    ? args.t('components.native-chat.fork.accessibleName', 'Fork: {{name}}', {
        name: args.displayTitle,
        interpolation: { escapeValue: false }
      })
    : args.tabTitle
  return [title, args.identityDetail, statusLabel].filter(Boolean).join(', ')
}

export function minimalSidebarStatusAccessibleLabel(
  row: Pick<MinimalSidebarRow, 'status' | 'settledState'>,
  t: Translate
): string {
  return minimalSidebarDisplayStatusLabel(
    row.settledState === 'settled' ? 'settled' : row.status,
    t
  )
}

export function minimalSidebarConversationStatusLabel(
  row: MinimalSidebarRow,
  t: Translate
): string {
  return minimalSidebarStatusAccessibleLabel(conversationDisplayState(row), t)
}

export function MinimalStatusDot({
  status,
  scoped = false,
  className
}: {
  status: MinimalSidebarTabDisplayStatus
  /** Wrap in a fixed 11px×12px token scope when rendered outside `.orca-ms-root`. */
  scoped?: boolean
  className?: string
}): React.JSX.Element {
  const isSettled = status === 'settled'
  const dot = (
    <span
      aria-hidden="true"
      className={cn(
        'orca-ms-dot',
        isSettled ? 'is-settled' : statusDotClassName(status),
        !scoped && className
      )}
      data-minimal-settled-symbol={isSettled ? 'check' : undefined}
    >
      {isSettled ? <Check className="orca-ms-settled-check" aria-hidden="true" /> : null}
    </span>
  )
  if (!scoped) {
    return dot
  }
  return (
    <span
      aria-hidden="true"
      className={cn('orca-ms-status-scope orca-ms-tab-status-slot', className)}
      data-minimal-status-dot={status}
    >
      {dot}
    </span>
  )
}
