import { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import type { NativeSettingsProjection } from '../../core-desktop/native-settings-projection'
import type * as UpdaterServiceSlot from '../updater-service-slot'
import { BunAotRuntimeManager } from '../../runtime/bun-aot-runtime-manager'
import { AgentStateRulesLiveUpdater } from '../../runtime/agent-state-rules/agent-state-rules-live-update'
import { ReleaseAssetPolicyLiveUpdater } from '../../remote-policies/release-asset-policy-live-update'
import {
  checkRemoteServerUpdater,
  downloadRemoteServerUpdater,
  installRemoteServerUpdater,
  isRemoteServerUpdaterConfigured
} from '../../runtime/hosts/management/remote-server-updater'
import { fetchNudge } from '../nudges/nudge-campaign'
import {
  scheduleMainWindowAutoUpdaterSetup,
  setupHeadlessServeAutoUpdater
} from './main-window-updater'
import { registerUpdaterHandlers } from './updater-ipc-handlers'

const { handlers, network, loadUpdaterService } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  network: vi.fn(async () => new Response(null, { status: 404 })),
  loadUpdaterService: vi.fn(async () => {
    throw new Error('updater service loaded')
  })
}))

vi.mock('electron', () => ({
  app: { getVersion: () => '1.4.214' },
  net: { fetch: network },
  ipcMain: {
    handle: (channel: string, callback: (event: unknown, ...args: unknown[]) => unknown) =>
      handlers.set(channel, callback),
    removeHandler: (channel: string) => handlers.delete(channel)
  }
}))
vi.mock('../../ipc/ui', () => ({ isTrustedUIRenderer: () => true }))
vi.mock('../../orca-profiles/cloud-auth/active-team-capabilities', () => ({}))
vi.mock('../../orca-profiles/profile-storage-paths', () => ({}))
vi.mock('../updater-service-slot', async (original) => ({
  ...(await original<typeof UpdaterServiceSlot>()),
  loadUpdaterService
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('keeps preview update checks idle without loading the updater or making release requests', async () => {
  vi.stubGlobal('__ORCA_FRIEND__', true)
  vi.stubGlobal('fetch', network)
  vi.useFakeTimers()

  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The scheduler only reads window events in this test.
  const window = new EventEmitter() as unknown as BrowserWindow
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Preview startup stops before reading settings.
  const nativeSettings = {} as NativeSettingsProjection
  scheduleMainWindowAutoUpdaterSetup(window, nativeSettings)
  setupHeadlessServeAutoUpdater(nativeSettings, { getAgentStatusSnapshotFn: () => [] }, {})
  window.emit('ready-to-show')
  await vi.advanceTimersByTimeAsync(86_400_000)

  registerUpdaterHandlers()
  const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)?.(null, ...args)
  expect(await invoke('updater:check', { includePrerelease: true })).toEqual({
    disabled: true,
    message:
      'Online updates are disabled in the Friends Preview. Ask the person who shared it for a newer build.'
  })
  expect(await invoke('updater:getStatus')).toEqual({ state: 'idle' })
  expect(await invoke('updater:getVersion')).toBe('1.4.214')
  expect(await invoke('updater:listBuilds', 'stable')).toEqual({
    ok: true,
    channel: 'stable',
    builds: []
  })
  for (const operation of [
    'download',
    'quitAndInstall',
    'dismissNudge',
    'dismissAvailableUpdate',
    'snoozeRequiredUpdate',
    'showLinuxPackage'
  ]) {
    expect(handlers.has(`updater:${operation}`)).toBe(true)
    expect(await invoke(`updater:${operation}`)).toBeUndefined()
  }
  expect(loadUpdaterService).not.toHaveBeenCalled()
  expect(await fetchNudge()).toBeNull()
  expect(isRemoteServerUpdaterConfigured()).toBe(false)
  await expect(checkRemoteServerUpdater('host', { targetTag: 'v1.4.215' })).rejects.toThrow(
    'remote_update_manual_required'
  )
  await expect(downloadRemoteServerUpdater('host')).rejects.toThrow('remote_update_manual_required')
  await expect(installRemoteServerUpdater('host')).rejects.toThrow('remote_update_manual_required')

  const deps = { isPackaged: true, userDataPath: '.', appVersion: '1.4.214', fetch: network }
  const rules = new AgentStateRulesLiveUpdater({
    ...deps,
    onActivated: () => {},
    readSettings: () => ({ agentStateRulesLiveUpdates: true })
  })
  const policies = new ReleaseAssetPolicyLiveUpdater(
    {
      name: 'policy',
      releaseTag: 'stable',
      assetName: 'policy.json',
      maxBytes: 1024,
      parse: () => ({ ok: true, policy: { revision: 1 } })
    },
    deps
  )
  try {
    await rules.start()
    await policies.start()
    await vi.advanceTimersByTimeAsync(86_400_000)
    await rules.refresh()
    await policies.refresh()
    const runtime = new BunAotRuntimeManager(deps.userDataPath, deps.appVersion)
    expect(await runtime.install()).toMatchObject({ state: 'unsupported', supported: false })
    expect(network).not.toHaveBeenCalled()
  } finally {
    rules.stop()
    policies.stop()
  }
  vi.stubGlobal('__ORCA_FRIEND__', false)
  await fetchNudge()
  expect(network).toHaveBeenCalledOnce()
})
