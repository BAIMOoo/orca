import type { LedgerPublicationSnapshot } from '../ledger/ledger-publication-store'
import type { ReportBlockTarget } from '../project/report-block-projector'

export function targetsChanged(
  snapshot: LedgerPublicationSnapshot | null,
  targets: ReportBlockTarget[]
) {
  return targets.some((target) => {
    const matches = (key: Pick<ReportBlockTarget, 'scope' | 'provider'>) =>
      key.scope === target.scope && key.provider === target.provider
    const block = snapshot?.blocks.find(matches)
    const observedAtMs = snapshot?.publication.manifest.find(matches)?.observedAtMs
    return (
      !block ||
      block.coverage !== target.coverage ||
      observedAtMs !== target.observedAtMs ||
      JSON.stringify(block.degradedReasons ?? []) !==
        JSON.stringify([...(target.degradedReasons ?? [])].sort())
    )
  })
}
