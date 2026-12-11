import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { resolveDeviceLabel } from './minimal-sidebar-devices'
import { INACTIVE_BOT_THRESHOLD_MS } from './minimal-sidebar-bot-groups'
import {
  applyRowSettlementState,
  compareMinimalStatus,
  isMinimalRowSettled,
  maxMinimalStatus,
  summarizeStatusCounts
} from './minimal-sidebar-model'
import type { MinimalSidebarProjectDescriptor } from './minimal-sidebar-project-catalog'
import { matchesMinimalSidebarQuery } from './minimal-sidebar-search'
import type {
  MinimalSidebarBotSummary,
  MinimalSidebarClosedSession,
  MinimalSidebarDeviceScope,
  MinimalSidebarProject,
  MinimalSidebarRow,
  MinimalSidebarSettlementMaps,
  MinimalSidebarStatus
} from './minimal-sidebar-types'

export {
  buildProjectCatalog,
  folderProjectKey,
  repoProjectKey,
  resolveBotBoundProjectKeys,
  type MinimalSidebarProjectDescriptor
} from './minimal-sidebar-project-catalog'

function compareProjectSessions(left: MinimalSidebarRow, right: MinimalSidebarRow): number {
  return (
    Number(Boolean(right.isPinned)) - Number(Boolean(left.isPinned)) ||
    compareMinimalStatus(left.status, right.status) ||
    right.lastActivityAt - left.lastActivityAt ||
    left.id.localeCompare(right.id)
  )
}

function compareProjects(left: MinimalSidebarProject, right: MinimalSidebarProject): number {
  return (
    compareMinimalStatus(left.highestStatus, right.highestStatus) ||
    Number(right.sessions.length > 0) - Number(left.sessions.length > 0) ||
    right.lastActivityAt - left.lastActivityAt ||
    left.name.localeCompare(right.name) ||
    left.projectKey.localeCompare(right.projectKey)
  )
}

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
  readonly closedSessions: readonly MinimalSidebarClosedSession[]
  readonly hostLabels: ReadonlyMap<ExecutionHostId, string>
  readonly deviceAliases?: Readonly<Record<string, string>>
  readonly localDeviceLabel: string
  readonly activeDevice: MinimalSidebarDeviceScope
  readonly fuseProjectBots: boolean
  readonly query: string
  readonly now: number
  readonly settlement?: MinimalSidebarSettlementMaps
}): {
  readonly projects: readonly MinimalSidebarProject[]
  readonly settledRows: readonly MinimalSidebarRow[]
  readonly allScopedActiveRows: readonly MinimalSidebarRow[]
} {
  const queryTrimmed = input.query.trim()
  const scopedCatalog =
    input.activeDevice === 'all'
      ? input.catalog
      : input.catalog.filter((project) => project.hostId === input.activeDevice)
  const catalogByKey = new Map(scopedCatalog.map((project) => [project.projectKey, project]))
  const sessionsByProject = new Map<string, MinimalSidebarRow[]>()
  const openSessionKeys = new Set<string>()
  const settledRows: MinimalSidebarRow[] = []
  const allScopedActiveRows: MinimalSidebarRow[] = []

  const pushSession = (projectKey: string, row: MinimalSidebarRow): void => {
    const list = sessionsByProject.get(projectKey)
    if (list) {
      list.push(row)
    } else {
      sessionsByProject.set(projectKey, [row])
    }
  }

  for (const rawRow of input.sessionRows) {
    if (input.activeDevice !== 'all' && rawRow.hostId !== input.activeDevice) {
      continue
    }
    if (rawRow.sessionId) {
      openSessionKeys.add(`${rawRow.hostId}\u0000${rawRow.sessionId}`)
    }
    const row = applyRowSettlementState(rawRow, input.settlement)
    if (row.settledState === 'settled') {
      if (matchesMinimalSidebarQuery(row, queryTrimmed)) {
        settledRows.push(row)
      }
      continue
    }
    allScopedActiveRows.push(row)
    if (row.projectKey && catalogByKey.has(row.projectKey)) {
      pushSession(row.projectKey, row)
    }
  }

  if (input.fuseProjectBots) {
    const botByKey = new Map(input.bots.map((entry) => [entry.botKey, entry]))
    for (const rawBotRow of input.botRows) {
      if (!rawBotRow.botKey) {
        continue
      }
      const botSummary = botByKey.get(rawBotRow.botKey)
      if (!botSummary || botSummary.paused || botSummary.bot.paused) {
        continue
      }
      if (rawBotRow.target.kind === 'chat' && rawBotRow.target.chat.closed) {
        continue
      }
      const boundKeys = (input.boundProjectKeysByBotKey.get(rawBotRow.botKey) ?? []).filter((key) =>
        catalogByKey.has(key)
      )
      if (boundKeys.length === 0) {
        continue
      }
      const row = applyRowSettlementState(rawBotRow, input.settlement)
      if (
        row.settledState === 'settled' ||
        isMinimalRowSettled(rawBotRow, input.settlement?.settledRows)
      ) {
        continue
      }
      const hasOpenTab = rawBotRow.target.kind === 'chat' && rawBotRow.target.chat.tab === true
      const isRecentHome =
        Boolean(rawBotRow.isHomeChat) &&
        !botSummary.offline &&
        row.lastActivityAt > 0 &&
        input.now - row.lastActivityAt <= INACTIVE_BOT_THRESHOLD_MS
      const isPendingOrActive =
        row.status !== 'idle' ||
        row.settledState === 'viewed' ||
        row.selected ||
        hasOpenTab ||
        isRecentHome
      if (!isPendingOrActive) {
        continue
      }
      for (const projectKey of boundKeys) {
        const project = catalogByKey.get(projectKey)!
        pushSession(projectKey, {
          ...row,
          id: `fused:${projectKey}:${row.id}`,
          settlementKey: row.settlementKey ?? row.id,
          isFusedBot: true,
          botId: botSummary.bot.id,
          projectKey,
          projectName: project.name,
          title: row.isHomeChat ? `${botSummary.name} · ${row.title}` : row.title
        })
      }
    }
  }

  for (const closed of input.closedSessions) {
    if (input.activeDevice !== 'all' && closed.hostId !== input.activeDevice) {
      continue
    }
    if (openSessionKeys.has(`${closed.hostId}\u0000${closed.sessionId}`)) {
      continue
    }
    const parsedHost = parseExecutionHostId(closed.hostId)
    const hostLabel = resolveDeviceLabel(
      parsedHost?.id ?? closed.hostId,
      input.hostLabels,
      input.localDeviceLabel,
      input.deviceAliases
    )
    const closedKey = `session:${closed.hostId}\u0000${closed.sessionId}`
    const closedRow: MinimalSidebarRow = {
      id: `closed:${closed.hostId}\u0000${closed.sessionId}`,
      settlementKey: closedKey,
      kind: 'closed_session',
      projectKey: closed.projectKey,
      projectName: closed.projectName,
      ...(closed.branchBadge ? { branchBadge: closed.branchBadge } : {}),
      sessionId: closed.sessionId,
      botKey: null,
      botId: null,
      botName: null,
      hostId: closed.hostId,
      hostLabel,
      title: closed.title,
      summary: closed.path,
      status: 'idle',
      settledState: 'settled',
      settledAt: closed.closedAt,
      unread: false,
      lastActivityAt: closed.closedAt,
      repoName: closed.projectName,
      branch: closed.branchBadge ?? '',
      path: closed.path,
      selected: false,
      target: {
        kind: 'closed_session',
        sessionId: closed.sessionId,
        workspaceId: closed.workspaceId,
        hostId: closed.hostId,
        ...(closed.agent ? { agent: closed.agent } : {})
      }
    }
    if (matchesMinimalSidebarQuery(closedRow, queryTrimmed)) {
      settledRows.push(closedRow)
    }
  }

  const projects: MinimalSidebarProject[] = []
  for (const descriptor of scopedCatalog) {
    const rawSessions = sessionsByProject.get(descriptor.projectKey) ?? []
    const projectMatches = matchesProjectMeta(descriptor, queryTrimmed)
    const filteredSessions = queryTrimmed
      ? rawSessions.filter((row) => projectMatches || matchesMinimalSidebarQuery(row, queryTrimmed))
      : rawSessions
    if (queryTrimmed && !projectMatches && filteredSessions.length === 0) {
      continue
    }
    const sortedSessions = filteredSessions.toSorted(compareProjectSessions)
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
      counts: summarizeStatusCounts(sortedSessions, input.settlement),
      lastActivityAt
    })
  }

  projects.sort(compareProjects)
  settledRows.sort(
    (left, right) =>
      (right.settledAt ?? right.lastActivityAt) - (left.settledAt ?? left.lastActivityAt) ||
      left.id.localeCompare(right.id)
  )

  return { projects, settledRows, allScopedActiveRows }
}
