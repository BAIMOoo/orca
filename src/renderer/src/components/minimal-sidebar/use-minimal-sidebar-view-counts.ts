import { useMemo } from 'react'
import {
  minimalSidebarRowSettlementKey,
  summarizeStatusCounts,
  type buildBotViewGroups
} from './minimal-sidebar-model'
import type { buildProjectTreeView } from './minimal-sidebar-project-tree'
import { buildDevicePills } from './minimal-sidebar-devices'
import { sumBotGroupStatusCounts } from './minimal-sidebar-bot-subscriptions-plan'
import type { MinimalSidebarDeviceScope, MinimalStatusCounts } from './minimal-sidebar-types'
import type { MinimalSidebarData } from './use-minimal-sidebar-data'

export function useMinimalSidebarViewCounts(
  data: MinimalSidebarData,
  allProjectTree: ReturnType<typeof buildProjectTreeView>,
  projectTree: ReturnType<typeof buildProjectTreeView>,
  allBotView: ReturnType<typeof buildBotViewGroups>,
  baselineBotView: Pick<ReturnType<typeof buildBotViewGroups>, 'groups'>,
  effectiveDevice: MinimalSidebarDeviceScope
) {
  const greenCounts = useMemo(() => {
    const counts = new Map<MinimalSidebarDeviceScope, number>([['all', 0]])
    const seen = new Set<string>()
    for (const row of allProjectTree.allScopedActiveRows) {
      if (row.status !== 'done_unread' || !row.unread) {
        continue
      }
      const key = minimalSidebarRowSettlementKey(row)
      if (!seen.has(key)) {
        seen.add(key)
        counts.set(row.hostId, (counts.get(row.hostId) ?? 0) + 1)
      }
    }
    counts.set('all', seen.size)
    return counts
  }, [allProjectTree.allScopedActiveRows])
  const devices = useMemo(
    () =>
      buildDevicePills(
        data.deviceDescriptors,
        allProjectTree.personalProjectSessions,
        data.allDevicesLabel,
        data.allDevicesFullName,
        undefined,
        allBotView.groups,
        greenCounts
      ),
    [
      data.deviceDescriptors,
      data.allDevicesLabel,
      data.allDevicesFullName,
      allProjectTree,
      allBotView,
      greenCounts
    ]
  )
  const doneUnreadCount = greenCounts.get(effectiveDevice) ?? 0
  const scopedSessionCounts = useMemo(() => {
    const counts = summarizeStatusCounts(projectTree.allScopedActiveRows, undefined, {
      projected: true
    })
    return {
      ...counts,
      doneUnread: doneUnreadCount,
      urgent: counts.needsYou + counts.failed + doneUnreadCount
    }
  }, [projectTree.allScopedActiveRows, doneUnreadCount])
  const scopedBotCounts = useMemo(() => {
    const counts = sumBotGroupStatusCounts(baselineBotView.groups)
    return {
      ...counts,
      doneUnread: doneUnreadCount,
      urgent: counts.needsYou + counts.failed + doneUnreadCount
    }
  }, [baselineBotView.groups, doneUnreadCount])
  const scopedCounts = useMemo<MinimalStatusCounts>(() => {
    const manual = summarizeStatusCounts(projectTree.personalProjectSessions, undefined, {
      projected: true
    })
    const needsYou = manual.needsYou + scopedBotCounts.needsYou
    const failed = manual.failed + scopedBotCounts.failed
    const working = manual.working + scopedBotCounts.working
    const doneUnread = doneUnreadCount
    return { needsYou, failed, working, doneUnread, urgent: needsYou + failed + doneUnread }
  }, [projectTree.personalProjectSessions, scopedBotCounts, doneUnreadCount])

  return {
    scopedSessionCounts,
    scopedBotCounts,
    scopedCounts,
    doneUnreadCount,
    readyToSettleCount: doneUnreadCount,
    devices
  }
}
