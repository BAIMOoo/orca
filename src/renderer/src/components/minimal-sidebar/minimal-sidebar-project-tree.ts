import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { buildBotViewGroups } from './minimal-sidebar-bot-groups'
import {
  applyRowSettlementState,
  maxMinimalStatus,
  minimalSidebarRowSettlementKey,
  summarizeStatusCounts
} from './minimal-sidebar-model'
import { orderMinimalSidebarEntries, orderMinimalSidebarRows } from './minimal-sidebar-manual-order'
import type {
  MinimalSidebarBotProjectBinding,
  MinimalSidebarProjectDescriptor
} from './minimal-sidebar-project-catalog'
import {
  buildClosedSessionRow,
  isClosedSessionExcludedOrOpen
} from './minimal-sidebar-project-tree-rows'
import {
  dedupeProjectSessionRows,
  resolvePrimaryBotProject,
  type MinimalSidebarSessionTabBinding
} from './minimal-sidebar-project-membership'
import { matchesMinimalSidebarQuery } from './minimal-sidebar-search'
import type {
  MinimalSidebarBotSummary,
  MinimalSidebarClosedSession,
  MinimalSidebarDeviceScope,
  MinimalSidebarManualOrder,
  MinimalSidebarProject,
  MinimalSidebarRow,
  MinimalSidebarSettledBotChatMeta,
  MinimalSidebarSettlementMaps,
  MinimalSidebarStatus
} from './minimal-sidebar-types'

export {
  buildProjectCatalog,
  folderProjectKey,
  repoProjectKey,
  resolveBotBoundProjectKeys,
  resolveBotProjectBindings,
  type MinimalSidebarBotProjectBinding,
  type MinimalSidebarProjectDescriptor
} from './minimal-sidebar-project-catalog'

function matchesProjectMeta(project: MinimalSidebarProjectDescriptor, query: string): boolean {
  const trimmed = query.trim().toLowerCase()
  if (!trimmed) {
    return true
  }
  const haystack =
    `${project.name} ${project.path} ${project.hostLabel} ${project.hostId}`.toLowerCase()
  return trimmed.split(/\s+/).every((token) => haystack.includes(token))
}

export function buildProjectTreeView(input: {
  readonly catalog: readonly MinimalSidebarProjectDescriptor[]
  readonly sessionRows: readonly MinimalSidebarRow[]
  readonly botRows: readonly MinimalSidebarRow[]
  readonly bots: readonly MinimalSidebarBotSummary[]
  readonly boundProjectKeysByBotKey: ReadonlyMap<string, readonly string[]>
  readonly botProjectBindingsByBotKey?: ReadonlyMap<string, MinimalSidebarBotProjectBinding>
  readonly closedSessions: readonly MinimalSidebarClosedSession[]
  readonly allOpenSessionKeys?: ReadonlySet<string>
  readonly excludedWorktreeIdentities?: ReadonlySet<string>
  readonly hostLabels: ReadonlyMap<ExecutionHostId, string>
  readonly deviceAliases?: Readonly<Record<string, string>>
  readonly localDeviceLabel: string
  readonly activeDevice: MinimalSidebarDeviceScope
  readonly fuseProjectBots?: boolean
  readonly query: string
  readonly now: number
  readonly settlement?: MinimalSidebarSettlementMaps
  readonly manualOrder?: MinimalSidebarManualOrder
  readonly projectedBots?: Pick<
    ReturnType<typeof buildBotViewGroups>,
    'allScopedActiveRows' | 'settledTopicChats'
  >
  readonly persistedSettledBotChats?: Readonly<Record<string, MinimalSidebarSettledBotChatMeta>>
  readonly freshChatBotKeys?: ReadonlySet<string>
}): {
  readonly projects: readonly MinimalSidebarProject[]
  readonly settledRows: readonly MinimalSidebarRow[]
  readonly personalProjectSessions: readonly MinimalSidebarRow[]
  readonly unboundBotSessions: readonly MinimalSidebarRow[]
  readonly allScopedActiveRows: readonly MinimalSidebarRow[]
  readonly sessionTabBindingsBySettlementKey: ReadonlyMap<
    string,
    readonly MinimalSidebarSessionTabBinding[]
  >
} {
  const queryTrimmed = input.query.trim()
  const catalogByKey = new Map(input.catalog.map((project) => [project.projectKey, project]))
  const sessionsByProject = new Map<string, MinimalSidebarRow[]>()
  const openSessionKeys = new Set<string>()
  const settledRows: MinimalSidebarRow[] = []
  const personalProjectSessions: MinimalSidebarRow[] = []
  const unboundBotSessions: MinimalSidebarRow[] = []
  const seenSettledKeys = new Set<string>()
  const allScopedActiveRows: MinimalSidebarRow[] = []
  const seenScopedActiveKeys = new Set<string>()

  const pushSession = (projectKey: string, row: MinimalSidebarRow): void => {
    const list = sessionsByProject.get(projectKey)
    if (list) {
      list.push(row)
    } else {
      sessionsByProject.set(projectKey, [row])
    }
  }

  const { rows: uniqueSessionRows, sessionTabBindingsBySettlementKey } = dedupeProjectSessionRows(
    input.sessionRows
  )
  for (const rawRow of uniqueSessionRows) {
    if (input.activeDevice !== 'all' && rawRow.hostId !== input.activeDevice) {
      continue
    }
    if (rawRow.sessionId) {
      openSessionKeys.add(`${rawRow.hostId}\u0000${rawRow.sessionId}`)
    }
    if (rawRow.target.kind === 'session' && rawRow.target.providerSessionId) {
      openSessionKeys.add(`${rawRow.hostId}\u0000${rawRow.target.providerSessionId}`)
    }
    const project = rawRow.projectKey ? catalogByKey.get(rawRow.projectKey) : undefined
    const row = applyRowSettlementState(
      project && rawRow.projectName !== project.name
        ? { ...rawRow, projectName: project.name }
        : rawRow,
      input.settlement
    )
    if (row.settledState === 'settled') {
      const key = minimalSidebarRowSettlementKey(row)
      if (!seenSettledKeys.has(key) && matchesMinimalSidebarQuery(row, queryTrimmed)) {
        seenSettledKeys.add(key)
        settledRows.push(row)
      }
      continue
    }
    const key = minimalSidebarRowSettlementKey(row)
    if (seenScopedActiveKeys.has(key)) {
      continue
    }
    allScopedActiveRows.push(row)
    personalProjectSessions.push(row)
    seenScopedActiveKeys.add(key)
    if (row.projectKey && catalogByKey.has(row.projectKey)) {
      pushSession(row.projectKey, row)
    }
  }

  const projectedBots =
    input.projectedBots ??
    buildBotViewGroups(input.bots, input.botRows, {
      activeDevice: input.activeDevice,
      query: '',
      now: input.now,
      settlement: input.settlement,
      manualOrder: input.manualOrder,
      persistedSettledBotChats: input.persistedSettledBotChats,
      freshChatBotKeys: input.freshChatBotKeys
    })
  const projectBotRow = (row: MinimalSidebarRow): MinimalSidebarRow => {
    const project = resolvePrimaryBotProject(
      row,
      input.botProjectBindingsByBotKey?.get(row.botKey ?? ''),
      input.boundProjectKeysByBotKey.get(row.botKey ?? ''),
      catalogByKey
    )
    const title =
      (row.isHomeChat || !project) && row.botName ? `${row.botName} · ${row.title}` : row.title
    return {
      ...row,
      ...(project
        ? {
            id: `fused:${project.projectKey}:${row.id}`,
            settlementKey: minimalSidebarRowSettlementKey(row),
            projectKey: project.projectKey,
            projectName: project.name
          }
        : {}),
      isFusedBot: true,
      title
    }
  }
  for (const botRow of projectedBots.allScopedActiveRows) {
    const row = projectBotRow(botRow)
    const key = minimalSidebarRowSettlementKey(row)
    if (seenScopedActiveKeys.has(key)) {
      continue
    }
    seenScopedActiveKeys.add(key)
    allScopedActiveRows.push(row)
    if (row.projectKey) {
      pushSession(row.projectKey, row)
    } else if (matchesMinimalSidebarQuery(row, queryTrimmed)) {
      unboundBotSessions.push(row)
    }
  }
  for (const botRow of projectedBots.settledTopicChats) {
    const row = projectBotRow(botRow)
    const key = minimalSidebarRowSettlementKey(row)
    if (!seenSettledKeys.has(key) && matchesMinimalSidebarQuery(row, queryTrimmed)) {
      seenSettledKeys.add(key)
      settledRows.push(row)
    }
  }

  for (const closed of input.closedSessions) {
    if (input.activeDevice !== 'all' && closed.hostId !== input.activeDevice) {
      continue
    }
    if (
      isClosedSessionExcludedOrOpen(
        closed,
        openSessionKeys,
        input.allOpenSessionKeys,
        input.excludedWorktreeIdentities
      )
    ) {
      continue
    }
    const { closedKey, row } = buildClosedSessionRow({
      closed,
      hostLabels: input.hostLabels,
      deviceAliases: input.deviceAliases,
      localDeviceLabel: input.localDeviceLabel
    })
    if (!seenSettledKeys.has(closedKey) && matchesMinimalSidebarQuery(row, queryTrimmed)) {
      seenSettledKeys.add(closedKey)
      settledRows.push(row)
    }
  }

  const projects: MinimalSidebarProject[] = []
  for (const descriptor of catalogByKey.values()) {
    const rawSessions = sessionsByProject.get(descriptor.projectKey) ?? []
    if (
      input.activeDevice !== 'all' &&
      descriptor.hostId !== input.activeDevice &&
      rawSessions.length === 0
    ) {
      continue
    }
    const projectMatches = matchesProjectMeta(descriptor, queryTrimmed)
    const filteredSessions = queryTrimmed
      ? rawSessions.filter((row) => projectMatches || matchesMinimalSidebarQuery(row, queryTrimmed))
      : rawSessions
    if (queryTrimmed && !projectMatches && filteredSessions.length === 0) {
      continue
    }
    const sortedSessions = orderMinimalSidebarRows(
      filteredSessions,
      input.manualOrder?.sessionsByProject[descriptor.projectKey] ?? []
    )
    let highestStatus: MinimalSidebarStatus = 'idle'
    let lastActivityAt = descriptor.lastActivityAt
    for (const row of sortedSessions) {
      highestStatus = maxMinimalStatus(highestStatus, row.status)
      if (row.lastActivityAt > lastActivityAt) {
        lastActivityAt = row.lastActivityAt
      }
    }
    projects.push({
      ...descriptor,
      sessions: sortedSessions,
      highestStatus,
      counts: summarizeStatusCounts(sortedSessions, input.settlement, { projected: true }),
      lastActivityAt
    })
  }

  const orderedProjects = orderMinimalSidebarEntries(
    projects,
    (project) => ({ key: project.projectKey }),
    (left, right) =>
      left.name.localeCompare(right.name) || left.projectKey.localeCompare(right.projectKey),
    input.manualOrder?.projects ?? [],
    'last'
  )
  settledRows.sort(
    (left, right) =>
      (right.settledAt ?? right.lastActivityAt) - (left.settledAt ?? left.lastActivityAt) ||
      left.id.localeCompare(right.id)
  )

  return {
    projects: orderedProjects,
    settledRows,
    personalProjectSessions,
    unboundBotSessions: orderMinimalSidebarRows(
      unboundBotSessions,
      input.manualOrder?.unboundBotSessions ?? []
    ),
    allScopedActiveRows,
    sessionTabBindingsBySettlementKey
  }
}
