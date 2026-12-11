import { isAiVaultAgent } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

/**
 * Deletes a non-structured CLI session's persisted AI Vault record.
 * Prefers `providerSessionId` over display `orcaSessionId` when matching Vault records,
 * and returns `false` whenever pre-delete Vault lookup fails or reports host/scope errors (B5).
 */
export async function deleteTerminalAiVaultRecord(args: {
  readonly sessionId: string
  readonly providerSessionId?: string | null
  readonly hostId: ExecutionHostId
  readonly path: string
  readonly agent?: string
  readonly filePath?: string
  readonly hostPairingRevision?: number
}): Promise<boolean> {
  if (typeof window === 'undefined' || typeof window.api?.aiVault?.deleteSession !== 'function') {
    return true
  }
  let agent = args.agent && isAiVaultAgent(args.agent) ? args.agent : undefined
  let filePath = args.filePath
  let pairingRevision = args.hostPairingRevision
  let vaultSessionId = args.providerSessionId?.trim() || args.sessionId

  if ((!agent || !filePath) && typeof window.api.aiVault.listSessions === 'function') {
    try {
      const listed = await window.api.aiVault.listSessions({
        executionHostScope: args.hostId,
        ...(args.path
          ? { scopePaths: [args.path], scopeOnly: true, unlimited: true }
          : { limit: 200 })
      })
      if (listed.cancelled || listed.wslReaderPreparing) {
        return false
      }
      const preferredId = args.providerSessionId?.trim()
      const match =
        (preferredId
          ? listed.sessions.find((candidate) => candidate.sessionId === preferredId)
          : undefined) ??
        listed.sessions.find((candidate) => candidate.sessionId === args.sessionId)
      if (!match) {
        const hasReadFailure = (listed.issues ?? []).some(
          (issue) =>
            issue.kind !== 'notice' &&
            (!issue.executionHostId || issue.executionHostId === args.hostId)
        )
        return !hasReadFailure
      }
      agent = match.agent
      filePath = match.filePath
      vaultSessionId = match.sessionId
      pairingRevision = pairingRevision ?? match.hostPairingRevision
    } catch {
      return false
    }
  }
  if (!agent || !filePath) {
    return true
  }
  try {
    const result = await window.api.aiVault.deleteSession({
      agent,
      sessionId: vaultSessionId,
      filePath,
      executionHostId: args.hostId,
      ...(pairingRevision !== undefined
        ? { expectedEnvironmentPairingRevision: pairingRevision }
        : {})
    })
    return result.outcome === 'deleted'
  } catch {
    return false
  }
}
