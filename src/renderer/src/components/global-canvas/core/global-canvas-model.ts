import {
  isMinimalSidebarHomeChat,
  minimalSidebarRowSettlementKey
} from '@/components/minimal-sidebar/minimal-sidebar-row-classification'
import {
  canDragSettleRow,
  minimalSidebarRowCompletion
} from '@/components/minimal-sidebar/minimal-sidebar-settlement'
import type { MinimalSidebarRow } from '@/components/minimal-sidebar/minimal-sidebar-types'
import type { MinimalSidebarCanvasHost } from '@/components/minimal-sidebar/minimal-sidebar-canvas-hosts'
import { chatPaneKey } from '../../../../../shared/agent-session/view/structured-agent-session-projection'
import type { CanvasLineageCard } from './global-canvas-lineage'
import {
  readCanvasContextUsage,
  type CanvasQuickPeekInput
} from './global-canvas-quick-peek-loader'
import type { CanvasHostHubModel, CanvasSessionCardModel } from './global-canvas-types'

export function canvasQuickPeekInput(row: MinimalSidebarRow): CanvasQuickPeekInput {
  const { target } = row
  const base = {
    rowKey: minimalSidebarRowSettlementKey(row),
    executionHostId:
      target.kind === 'chat' || target.kind === 'bot_home'
        ? target.bot.hostId
        : target.kind === 'closed_session'
          ? (target.physicalHostId ?? target.hostId)
          : target.hostId,
    fallbackSummary: row.question || row.summary || null
  }
  if (target.kind === 'chat' || target.kind === 'bot_home') {
    const sessionId =
      target.kind === 'chat'
        ? target.chat.run
          ? null
          : target.chat.liveSessionId || target.chat.chatId
        : target.bot.chatSessionId
    return { ...base, source: sessionId ? { kind: 'structured', sessionId } : null }
  }
  if (target.isStructuredChat) {
    return {
      ...base,
      source: target.sessionId ? { kind: 'structured', sessionId: target.sessionId } : null
    }
  }
  const sessionId = target.providerSessionId ?? target.sessionId
  return {
    ...base,
    source:
      sessionId && target.agent
        ? {
            kind: 'terminal',
            sessionId,
            agent: target.agent,
            transcriptPath: target.kind === 'closed_session' ? target.filePath : undefined
          }
        : null
  }
}

function projectCard(
  row: MinimalSidebarRow,
  host: MinimalSidebarCanvasHost
): CanvasSessionCardModel {
  const peek = canvasQuickPeekInput(row)
  const { target } = row
  const bot = target.kind === 'chat' || target.kind === 'bot_home' ? target.bot : undefined
  const groupKind = row.projectKey || !row.botKey ? 'project' : 'bot'
  const visualState = row.settledState === 'settled' ? 'settled' : row.status
  return {
    rowKey: peek.rowKey,
    hostId: host.hostId,
    hostLabel: host.label,
    groupKey:
      groupKind === 'bot'
        ? row.botKey!
        : (row.projectKey ?? JSON.stringify([host.hostId, row.repoName])),
    groupLabel:
      groupKind === 'bot' ? (row.botName ?? row.title) : (row.projectName ?? row.repoName),
    groupKind,
    title: row.title,
    subtitle: row.branchBadge ?? row.contextLabel,
    kind: isMinimalSidebarHomeChat(row)
      ? 'bot-home'
      : target.kind === 'chat'
        ? 'bot-chat'
        : 'session',
    visualState,
    isProtectedViewed:
      row.settledState === 'viewed' || minimalSidebarRowCompletion(row) === 'ready_viewed',
    canSettle: visualState !== 'settled' && canDragSettleRow(row).allowed,
    lastActivityAt: row.lastActivityAt > 0 ? row.lastActivityAt : null,
    summaryPreview: peek.fallbackSummary ?? undefined,
    contextUsagePercent: host.isOnline ? readCanvasContextUsage(peek) : null,
    pixelAvatarId: bot?.id,
    agentKind:
      target.kind === 'session' || target.kind === 'closed_session' ? target.agent : bot?.agent,
    tuckedInTray: false,
    slotOrder: -1,
    executionHostId: peek.executionHostId,
    sessionId: peek.source?.sessionId ?? row.sessionId ?? null,
    tabRef: target.kind === 'session' ? { tabId: target.tabId, paneKey: target.paneKey } : null
  }
}

export function buildGlobalCanvasModel(input: {
  allActiveRows: readonly MinimalSidebarRow[]
  settledRows: readonly MinimalSidebarRow[]
  hosts: readonly MinimalSidebarCanvasHost[]
}) {
  const hosts: CanvasHostHubModel[] = input.hosts.map((host) => ({
    ...host,
    resources: null,
    sessionCount: 0,
    attentionCount: 0,
    workingCount: 0
  }))
  const byHost = new Map(hosts.map((host) => [host.hostId, host]))
  const rows = new Map<string, MinimalSidebarRow>()
  const cards: CanvasSessionCardModel[] = []
  const lineageCards: CanvasLineageCard[] = []
  for (const row of [...input.allActiveRows, ...input.settledRows]) {
    const host = byHost.get(row.hostId)
    if (!host) {
      continue
    }
    const rowKey = minimalSidebarRowSettlementKey(row)
    if (rows.has(rowKey)) {
      continue
    }
    const card = projectCard(row, host)
    rows.set(rowKey, row)
    cards.push(card)
    if (card.visualState !== 'settled') {
      host.sessionCount++
      if (card.visualState === 'working') {
        host.workingCount++
      } else if (
        card.visualState === 'needs_you' ||
        card.visualState === 'failed' ||
        (card.visualState === 'done_unread' && !card.isProtectedViewed)
      ) {
        host.attentionCount++
      }
    }
    const peek = canvasQuickPeekInput(row)
    const sessionId = peek.source?.kind === 'structured' ? peek.source.sessionId : undefined
    lineageCards.push({
      rowKey,
      hostId: peek.executionHostId,
      sessionId,
      paneKey: card.tabRef?.paneKey ?? (sessionId ? chatPaneKey(sessionId) : undefined)
    })
  }
  return { hosts, cards, rows, lineageCards }
}
