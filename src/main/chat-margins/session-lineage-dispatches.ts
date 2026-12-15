import { isAgentSessionId } from '../../shared/agent-session/identity/agent-session-id'
import {
  chatPaneKey,
  chatPaneKeySessionId
} from '../../shared/agent-session/view/chat-pane-address'
import { creatorFirstParent } from '../runtime/orchestration/crew/crew-rules'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import {
  DISPATCH_LINK_COLUMNS,
  DISPATCH_LINK_JOINS,
  REMOTE_DISPATCH_LINK_COLUMNS,
  REMOTE_DISPATCH_LINK_JOINS,
  dispatchLinkRows,
  type DispatchCreatorLink
} from '../runtime/orchestration/db/dispatch-context/dispatch-links-by-id'
import { exposeUtcTimestamp } from '../runtime/orchestration/db/utc-timestamp'

export type LineageDispatch = DispatchCreatorLink & {
  sessionId: string | null
  creatorDispatchId: string | null
  itemId: string | null
  createdAt: number | null
  remote: boolean
}

const LOCAL = `SELECT ${DISPATCH_LINK_COLUMNS}, d.created_at,
  d.creator_dispatch_id, d.origin_ref, 0 AS remote FROM dispatch_contexts d ${DISPATCH_LINK_JOINS}`
const REMOTE = `SELECT ${REMOTE_DISPATCH_LINK_COLUMNS}, rd.created_at,
  NULL AS creator_dispatch_id, NULL AS origin_ref, 1 AS remote
  FROM remote_dispatches rd ${REMOTE_DISPATCH_LINK_JOINS}`

export function lineageDispatchReads(db: OrchestrationDb) {
  const byWorker = db.db.prepare(`${LOCAL} WHERE d.assignee_orca_session_id = ?
    ORDER BY d.creator_orca_session_id IS d.assignee_orca_session_id, d.created_at DESC, d.id DESC LIMIT 1`)
  const byPane = db.db
    .prepare(`${LOCAL} WHERE d.assignee_pane_key = ? AND d.assignee_orca_session_id IS NULL
    ORDER BY d.created_at DESC, d.id DESC LIMIT 1`)
  const byId = db.db.prepare(`${LOCAL} WHERE d.id = ?`)
  const children = db.db.prepare(`
    SELECT * FROM (
      ${LOCAL} WHERE d.creator_orca_session_id = ?1
        OR (d.creator_orca_session_id IS NULL AND (d.creator_dispatch_id = ?2 OR d.creator_pane_key = ?3))
      UNION ALL
      ${REMOTE} WHERE rd.creator_orca_session_id = ?1
        OR (rd.creator_orca_session_id IS NULL AND rd.creator_pane_key = ?3)
    ) ORDER BY created_at, id, remote LIMIT ?4`)

  const decode = (row: ReturnType<typeof byId.get>): LineageDispatch[] => {
    const link = row && dispatchLinkRows([row])[0]
    if (!row || !link) {
      return []
    }
    const stamp = typeof row.created_at === 'string' ? exposeUtcTimestamp(row.created_at) : null
    const at = stamp ? Date.parse(stamp) : Number.NaN
    const remote = row.remote === 1
    const assignee =
      link.assigneeOrcaSessionId ??
      (link.assigneePaneKey && chatPaneKeySessionId(link.assigneePaneKey))
    return [
      {
        ...link,
        sessionId: isAgentSessionId(assignee) ? assignee : null,
        creatorDispatchId:
          typeof row.creator_dispatch_id === 'string' ? row.creator_dispatch_id : null,
        itemId:
          typeof row.origin_ref === 'string' && row.origin_ref.startsWith('bot-item:')
            ? row.origin_ref.slice('bot-item:'.length) || null
            : null,
        createdAt: Number.isFinite(at) ? at : null,
        remote
      }
    ]
  }

  return {
    byWorker: (sessionId: string) =>
      decode(byWorker.get(sessionId) ?? byPane.get(chatPaneKey(sessionId)))[0],
    children: (sessionId: string | null, dispatch: LineageDispatch | undefined, limit: number) =>
      children
        .all(
          sessionId,
          dispatch?.id ?? null,
          sessionId ? chatPaneKey(sessionId) : (dispatch?.assigneePaneKey ?? null),
          limit
        )
        .flatMap(decode),
    parent(dispatch: LineageDispatch) {
      const direct = isAgentSessionId(dispatch.creatorOrcaSessionId)
        ? dispatch.creatorOrcaSessionId
        : undefined
      const paneSession = dispatch.creatorPaneKey && chatPaneKeySessionId(dispatch.creatorPaneKey)
      const legacyParent = isAgentSessionId(paneSession) ? paneSession : undefined
      const creator = dispatch.creatorDispatchId
        ? decode(byId.get(dispatch.creatorDispatchId))[0]
        : dispatch.creatorPaneKey
          ? decode(byPane.get(dispatch.creatorPaneKey))[0]
          : undefined
      return creatorFirstParent<LineageDispatch | string>(direct ?? creator, legacyParent, false)
    }
  }
}
