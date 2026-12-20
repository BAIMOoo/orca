import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { MinimalSidebarSettleOnlyReason } from './minimal-sidebar-settle-tab-close'

export function showMinimalSidebarSettleNotice(reason: MinimalSidebarSettleOnlyReason): void {
  switch (reason) {
    case 'no_open_tab':
      return
    case 'pinned':
      toast.info(
        translate('minimalSidebar.settleRetainedPinned', 'Settled. Pinned tabs remain open.')
      )
      return
    case 'provisional':
      toast.info(
        translate(
          'minimalSidebar.settleRetainedProvisional',
          'Settled. Tabs remain open while the session starts.'
        )
      )
      return
    case 'non_chat_tab':
      toast.info(
        translate(
          'minimalSidebar.settleRetainedNonChat',
          'Settled. Terminal or non-chat tabs remain open.'
        )
      )
      return
    case 'protected_workspace':
      toast.info(
        translate(
          'minimalSidebar.settleRetainedWorkspace',
          'Settled. Tabs remain open to protect other workspace views.'
        )
      )
      return
    case 'unverified_host':
      toast.info(
        translate(
          'minimalSidebar.settleRetainedHost',
          'Settled. Tabs remain open because their host could not be verified for closing.'
        )
      )
  }
}
