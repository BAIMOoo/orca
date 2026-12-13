import type { buildBotViewGroups } from './minimal-sidebar-bot-groups'
import type { buildProjectTreeView } from './minimal-sidebar-project-tree'
import {
  minimalSidebarRowOrderEntry,
  orderMinimalSidebarRows,
  type MinimalSidebarOrderInventory,
  type MinimalSidebarOrderGroup
} from './minimal-sidebar-manual-order'
import { matchesMinimalSidebarQuery } from './minimal-sidebar-search'
import type { MinimalSidebarDeviceScope, MinimalSidebarManualOrder } from './minimal-sidebar-types'

type BotView = ReturnType<typeof buildBotViewGroups>
type ProjectTree = ReturnType<typeof buildProjectTreeView>

export function scopeMinimalSidebarBotView(
  view: BotView,
  device: MinimalSidebarDeviceScope
): BotView {
  if (device === 'all') {
    return view
  }
  const groupInScope = (group: BotView['groups'][number]) => group.bot.hostId === device
  return {
    groups: view.groups.filter(groupInScope),
    activeGroups: view.activeGroups.filter(groupInScope),
    inactiveGroups: view.inactiveGroups.filter(groupInScope),
    allScopedActiveRows: view.allScopedActiveRows.filter((row) => row.hostId === device),
    settledTopicChats: view.settledTopicChats.filter((row) => row.hostId === device)
  }
}

export function withMinimalSidebarPersonalSessions(
  view: BotView,
  tree: ProjectTree,
  query: string,
  order?: MinimalSidebarManualOrder
) {
  return {
    ...view,
    allScopedActiveRows: [...view.allScopedActiveRows, ...tree.personalProjectSessions],
    personalProjectSessions: orderMinimalSidebarRows(
      tree.personalProjectSessions.filter((row) => matchesMinimalSidebarQuery(row, query)),
      order?.personalSessionsInBots ?? []
    ),
    settledRows: tree.settledRows
  }
}

export function collectMinimalSidebarOrderInventory(
  tree: ProjectTree,
  bots: BotView
): MinimalSidebarOrderInventory {
  return [
    {
      group: { list: 'projects' },
      entries: tree.projects.map((project) => ({ key: project.projectKey }))
    },
    ...tree.projects.map((project) => ({
      group: { list: 'sessionsByProject' as const, groupKey: project.projectKey },
      entries: project.sessions.map(minimalSidebarRowOrderEntry)
    })),
    {
      group: { list: 'unboundBotSessions' },
      entries: tree.unboundBotSessions.map(minimalSidebarRowOrderEntry)
    },
    { group: { list: 'bots' }, entries: bots.groups.map((group) => ({ key: group.bot.botKey })) },
    ...bots.groups.map((group) => ({
      group: { list: 'topicsByBot' as const, groupKey: group.bot.botKey },
      entries: group.topicRows.map(minimalSidebarRowOrderEntry)
    })),
    {
      group: { list: 'personalSessionsInBots' },
      entries: tree.personalProjectSessions
        .map(minimalSidebarRowOrderEntry)
        .sort((left, right) => left.key.localeCompare(right.key))
    }
  ]
}

export function scopedMinimalSidebarOrderKeys(
  group: MinimalSidebarOrderGroup,
  tree: ProjectTree,
  bots: ReturnType<typeof withMinimalSidebarPersonalSessions>,
  device: MinimalSidebarDeviceScope
): readonly string[] {
  switch (group.list) {
    case 'projects':
      return tree.projects
        .filter((project) => device === 'all' || project.hostId === device)
        .map((project) => project.projectKey)
    case 'bots':
      return bots.activeGroups.map((group) => group.bot.botKey)
    case 'sessionsByProject':
      return (
        tree.projects.find((project) => project.projectKey === group.groupKey)?.sessions ?? []
      ).map((row) => minimalSidebarRowOrderEntry(row).key)
    case 'topicsByBot':
      return (bots.groups.find((bot) => bot.bot.botKey === group.groupKey)?.topicRows ?? []).map(
        (row) => minimalSidebarRowOrderEntry(row).key
      )
    case 'unboundBotSessions':
      return tree.unboundBotSessions.map((row) => minimalSidebarRowOrderEntry(row).key)
    case 'personalSessionsInBots':
      return bots.personalProjectSessions.map((row) => minimalSidebarRowOrderEntry(row).key)
  }
}
