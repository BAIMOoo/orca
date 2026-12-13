import type { AgentSessionStatusSummary } from '../../../../../shared/agent-session/agent-session-wire'

const MAX_TOMBSTONE_RECEIPTS = 2_048

type MirroredReceipt = { authorityAt: number; receivedAt: number; fault: boolean }

export type StructuredAgentSessionStatusReceipts = {
  observe: (
    session: Pick<AgentSessionStatusSummary, 'sessionId' | 'updatedAt' | 'turnOutcome'>
  ) => void
  remove: (sessionId: string) => void
  receiptFor: (sessionId: string, authorityAt: number) => number | undefined
}

function setBoundedReceipt(
  map: Map<string, MirroredReceipt>,
  sessionId: string,
  receipt: MirroredReceipt
): void {
  map.delete(sessionId)
  map.set(sessionId, receipt)
  if (map.size > MAX_TOMBSTONE_RECEIPTS) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) {
      map.delete(oldest)
    }
  }
}

/** Track first local receipt per paired-host session: live entries mirror snapshot lifetime (never evicted mid-snapshot), while removed tombstones are bounded in separate fault and normal pools. */
export function createStructuredAgentSessionStatusReceipts(): StructuredAgentSessionStatusReceipts {
  const live = new Map<string, MirroredReceipt>()
  const faultTombstones = new Map<string, MirroredReceipt>()
  const normalTombstones = new Map<string, MirroredReceipt>()

  const read = (sessionId: string): MirroredReceipt | undefined =>
    live.get(sessionId) ?? faultTombstones.get(sessionId) ?? normalTombstones.get(sessionId)

  return {
    observe: (session) => {
      const isFault = session.turnOutcome === 'failure' || session.turnOutcome === 'interruption'
      const existing = read(session.sessionId)
      const next: MirroredReceipt =
        existing && session.updatedAt <= existing.authorityAt
          ? {
              authorityAt: existing.authorityAt,
              receivedAt: existing.receivedAt,
              fault: existing.fault || isFault
            }
          : { authorityAt: session.updatedAt, receivedAt: Date.now(), fault: isFault }
      faultTombstones.delete(session.sessionId)
      normalTombstones.delete(session.sessionId)
      live.set(session.sessionId, next)
    },
    remove: (sessionId) => {
      const existing = live.get(sessionId)
      if (!existing) {
        return
      }
      live.delete(sessionId)
      setBoundedReceipt(existing.fault ? faultTombstones : normalTombstones, sessionId, existing)
    },
    receiptFor: (sessionId, authorityAt) => {
      const existing = read(sessionId)
      return existing && authorityAt <= existing.authorityAt ? existing.receivedAt : undefined
    }
  }
}
