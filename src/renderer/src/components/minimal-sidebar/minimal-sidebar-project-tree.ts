import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { INACTIVE_BOT_THRESHOLD_MS } from './minimal-sidebar-bot-groups'
import {
  applyRowSettlementState,
  compareMinimalStatus,
  isMinimalRowSettled,
  maxMinimalStatus,
  minimalSidebarRowSettlementKey,
  summarizeStatusCounts
} from './minimal-sidebar-model'
import type {
  MinimalSidebarBotProjectBinding,
  MinimalSidebarProjectDescriptor
} from './minimal-sidebar-project-catalog'
import {
  buildClosedSessionRow,
  isClosedSessionExcludedOrOpen,
  resolveFusedRowProjectKeys
} from './minimal-sidebar-project-tree-rows'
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
  resolveBotProjectBindings,
  type MinimalSidebarBotProjectBinding,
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
  readonly botProjectBindingsByBotKey?: ReadonlyMap<string, MinimalSidebarBotProjectBinding>
  readonly closedSessions: readonly MinimalSidebarClosedSession[]
  readonly allOpenSessionKeys?: ReadonlySet<string>
  readonly excludedWorktreeIdentities?: ReadonlySet<string>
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

  for (const rawRow of input.sessionRows) {
    if (input.activeDevice !== 'all' && rawRow.hostId !== input.activeDevice) {
      continue
    }
    if (rawRow.sessionId) {
      openSessionKeys.add(`${rawRow.hostId}\u0000${rawRow.sessionId}`)
    }
    if (rawRow.target.kind === 'session' && rawRow.target.providerSessionId) {
      openSessionKeys.add(`${rawRow.hostId}\u0000${rawRow.target.providerSessionId}`)
    }
    const row = applyRowSettlementState(rawRow, input.settlement)
    if (row.settledState === 'settled') {
      const key = minimalSidebarRowSettlementKey(row)
      if (!seenSettledKeys.has(key) && matchesMinimalSidebarQuery(row, queryTrimmed)) {
        seenSettledKeys.add(key)
        settledRows.push(row)
      }
      continue
    }
    allScopedActiveRows.push(row)
    seenScopedActiveKeys.add(minimalSidebarRowSettlementKey(row))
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
      const boundKeys = resolveFusedRowProjectKeys(
        rawBotRow,
        input.botProjectBindingsByBotKey?.get(rawBotRow.botKey),
        input.boundProjectKeysByBotKey.get(rawBotRow.botKey),
        catalogByKey
      )
      if (boundKeys.length === 0) {
        continue
      }
      const row = applyRowSettlementState(rawBotRow, input.settlement)
      const isClosedTopic =
        !rawBotRow.isHomeChat && rawBotRow.target.kind === 'chat' && rawBotRow.target.chat.closed
      const isSettledTopic =
        !rawBotRow.isHomeChat &&
        (isClosedTopic ||
          row.settledState === 'settled' ||
          isMinimalRowSettled(rawBotRow, input.settlement?.settledRows))
      if (isSettledTopic) {
        const key = minimalSidebarRowSettlementKey(rawBotRow)
        const primaryProject = catalogByKey.get(boundKeys[0]!)!
        const closedAt =
          rawBotRow.target.kind === 'chat' ? rawBotRow.target.chat.closedAt : undefined
        const settledFused: MinimalSidebarRow = {
          ...row,
          id: `fused-settled:${primaryProject.projectKey}:${row.id}`,
          settlementKey: key,
          isFusedBot: true,
          botId: botSummary.bot.id,
          projectKey: primaryProject.projectKey,
          projectName: primaryProject.name,
          status: 'idle',
          unread: false,
          settledState: 'settled',
          settledAt: row.settledAt ?? closedAt ?? row.lastActivityAt
        }
        if (!seenSettledKeys.has(key) && matchesMinimalSidebarQuery(settledFused, queryTrimmed)) {
          seenSettledKeys.add(key)
          settledRows.push(settledFused)
        }
        continue
      }
      if (rawBotRow.target.kind === 'chat' && rawBotRow.target.chat.closed) {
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
      const dedupeKey = minimalSidebarRowSettlementKey(rawBotRow)
      for (const projectKey of boundKeys) {
        const project = catalogByKey.get(projectKey)!
        const fusedRow: MinimalSidebarRow = {
          ...row,
          id: `fused:${projectKey}:${row.id}`,
          settlementKey: dedupeKey,
          isFusedBot: true,
          botId: botSummary.bot.id,
          projectKey,
          projectName: project.name,
          title: row.isHomeChat ? `${botSummary.name} · ${row.title}` : row.title
        }
        pushSession(projectKey, fusedRow)
        if (!seenScopedActiveKeys.has(dedupeKey)) {
          seenScopedActiveKeys.add(dedupeKey)
          allScopedActiveRows.push(fusedRow)
        }
      }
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
