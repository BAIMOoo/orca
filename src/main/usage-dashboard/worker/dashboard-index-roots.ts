import { USAGE_DASHBOARD_PROVIDERS } from '../../../shared/usage-dashboard/constants'
import type { UsageDashboardProviderId } from '../../../shared/usage-dashboard/types'
import type { UsageStoreHost } from '../../usage/usage-store-host'
import type { LedgerPublicationSnapshot } from '../ledger/ledger-publication-store'

export class DashboardIndexRoots {
  private catalogKey = ''
  private claudeProfileDirs: string[] = []
  private openCodeAccountDataDirs: string[] = []

  constructor(
    private readonly host: UsageStoreHost,
    private readonly home: string,
    private readonly environment: NodeJS.ProcessEnv
  ) {}

  async collect(
    providers: UsageDashboardProviderId[],
    admissionChanged: boolean,
    snapshot: LedgerPublicationSnapshot | null
  ) {
    const catalog = await this.host.readCatalog()
    const key = JSON.stringify(
      catalog.worktreesByRepo.map(([, worktrees]) => worktrees.map((worktree) => worktree.path))
    )
    const discover = new Set(admissionChanged ? USAGE_DASHBOARD_PROVIDERS : providers)
    if (key !== this.catalogKey) {
      for (const entry of snapshot?.publication.manifest ?? []) {
        if (entry.coverage !== 'building') {
          discover.add(entry.provider)
        }
      }
    }
    const [claudeProfileDirs, openCodeAccountDataDirs] = await Promise.all([
      discover.has('claude') ? this.host.claudeProfileDirs() : this.claudeProfileDirs,
      discover.has('opencode') ? this.host.openCodeAccountDataDirs() : this.openCodeAccountDataDirs
    ])
    this.catalogKey = key
    this.claudeProfileDirs = claudeProfileDirs
    this.openCodeAccountDataDirs = openCodeAccountDataDirs
    return {
      catalog,
      rootsSnapshot: {
        userDataPath: this.host.userDataPath,
        home: this.home,
        environment: {
          XDG_DATA_HOME: this.environment.XDG_DATA_HOME,
          CODEX_HOME: this.environment.CODEX_HOME,
          OPENCODE_DB: this.environment.OPENCODE_DB,
          HOME: this.environment.HOME,
          USERPROFILE: this.environment.USERPROFILE
        },
        claudeProfileDirs,
        openCodeAccountDataDirs
      }
    }
  }
}
