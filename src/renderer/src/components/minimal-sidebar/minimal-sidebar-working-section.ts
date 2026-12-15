import type { Translate } from '@/i18n/use-translate'
import type { MinimalSidebarWorkingStatus } from './minimal-sidebar-working-view'

export function workingSectionMeta(
  status: MinimalSidebarWorkingStatus,
  t: Translate
): { readonly label: string; readonly toneClass: string } {
  if (status === 'needs_you') {
    return {
      label: t('minimalSidebar.workingSectionNeedsYou', 'Needs you'),
      toneClass: 'is-yellow'
    }
  }
  if (status === 'failed') {
    return {
      label: t('minimalSidebar.workingSectionFailed', 'Failed'),
      toneClass: 'is-red'
    }
  }
  return {
    label: t('minimalSidebar.workingSectionWorking', 'Working'),
    toneClass: 'is-blue'
  }
}
