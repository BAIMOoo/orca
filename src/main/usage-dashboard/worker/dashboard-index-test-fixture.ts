import { build } from 'esbuild'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { beforeAll, afterAll } from 'vitest'
import type { UsageStoreHost } from '../../usage/usage-store-host'
import type { DashboardSyncPages } from '../maintenance/dashboard-sync-pages'
import { UsageDashboardService } from '../usage-dashboard-service'

export { agyFixture, codexFixture, writeDashboardFixture } from '../usage-dashboard-test-fixture'

let directory: string
let workerPath: string
beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'orca-dashboard-worker-bundle-'))
  workerPath = join(directory, 'usage-scan-worker-entry.cjs')
  await build({
    entryPoints: [resolve('src/main/usage/scan-worker/usage-scan-worker-entry.ts')],
    outfile: workerPath,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    logLevel: 'silent'
  })
})
afterAll(async () => {
  await rm(directory, { recursive: true, force: true })
})

export async function dashboardFixture() {
  const directory = await mkdtemp(join(tmpdir(), 'orca-usage-dashboard-index-'))
  const userData = join(directory, 'user-data')
  const home = join(directory, 'home')
  const host: UsageStoreHost = {
    userDataPath: userData,
    signal: new AbortController().signal,
    readCatalog: async () => ({ repoIds: [], worktreesByRepo: [] }),
    claudeProfileDirs: async () => [],
    openCodeAccountDataDirs: async () => [],
    telemetry: { isEnabled: async () => false, capture: async () => false }
  }
  const services: UsageDashboardService[] = []
  const createService = (pages?: DashboardSyncPages) => {
    const service = new UsageDashboardService(host, home, {}, workerPath, pages)
    services.push(service)
    return service
  }
  return {
    userData,
    home,
    host,
    service: createService(),
    createService,
    workerPath,
    cleanup: async () => {
      await Promise.all(services.map((service) => service.dispose()))
      await rm(directory, { recursive: true, force: true })
    }
  }
}
