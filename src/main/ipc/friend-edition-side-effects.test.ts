import { afterEach, expect, it, vi } from 'vitest'
import {
  applyAgentStatusHooksEnabled,
  installManagedAgentHooks,
  removeManagedAgentHooksAsync
} from '../agent-hooks/installation/managed-agent-hook-controls'
import { reconcileStartupManagedAgentHooks } from '../agent-hooks/installation/managed-agent-hook-startup'
import type { Store } from '../persistence/loading-store/store'
import { registerOrcaProtocolClient } from '../startup/open-routing/orca-protocol-registration'
import { registerCliHandlers } from './cli'
import { registerOrcaUninstallHandlers } from './orca-uninstall'

const { handlers, writeGlobal } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  writeGlobal: vi.fn(() => {
    throw new Error('unexpected global write')
  })
}))

vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => '.' },
  shell: {},
  ipcMain: {
    handle: (channel: string, callback: (event: unknown, ...args: unknown[]) => unknown) =>
      handlers.set(channel, callback)
  }
}))
vi.mock('../cli/cli-installer', () => ({
  CliInstaller: class {
    install = writeGlobal
    remove = writeGlobal
  }
}))
vi.mock('../cli/wsl/wsl-cli-installer', () => ({
  WslCliInstaller: class {
    install = writeGlobal
    remove = writeGlobal
  }
}))
vi.mock('../agent-hooks/installation/managed-agent-hook-registry', () => ({
  MANAGED_AGENT_HOOK_INSTALLERS: [['claude', writeGlobal]],
  MANAGED_AGENT_HOOK_SCRIPT_REFRESHERS: [['claude', writeGlobal]],
  MANAGED_AGENT_HOOK_REMOVERS: [['claude', writeGlobal]],
  MANAGED_AGENT_HOOK_ASYNC_REMOVERS: [['grok', writeGlobal]]
}))
vi.mock('../startup/shell-environment/hydrate-shell-path', () => ({
  hydrateShellPath: vi.fn(async () => ({ ok: false }))
}))

afterEach(() => vi.unstubAllGlobals())

it('keeps the packaged Windows protocol registration available in the normal edition', () => {
  const register = vi.fn(() => true)
  expect(
    registerOrcaProtocolClient(
      {
        isPackaged: true,
        isDefaultProtocolClient: () => false,
        setAsDefaultProtocolClient: register
      },
      { platform: 'win32', desktopLaunch: true }
    )
  ).toBe(true)
  expect(register).toHaveBeenCalledWith('orca')
})

it('refuses global protocol, hook and CLI mutations and exits the uninstall flow before inspecting the install', async () => {
  vi.stubGlobal('__ORCA_FRIEND__', true)
  expect(
    registerOrcaProtocolClient(
      {
        isPackaged: true,
        isDefaultProtocolClient: () => false,
        setAsDefaultProtocolClient: writeGlobal
      },
      { platform: 'win32', desktopLaunch: true }
    )
  ).toBe(false)
  reconcileStartupManagedAgentHooks({
    getSettings: () => ({ agentStatusHooksEnabled: true }),
    isQuitting: () => false,
    shouldHydrateShellPath: false
  })
  expect(await installManagedAgentHooks({ agentStatusHooksEnabled: true })).toEqual([])
  expect(await applyAgentStatusHooksEnabled(false)).toEqual([])
  expect(await removeManagedAgentHooksAsync()).toEqual([])

  registerCliHandlers()
  for (const channel of ['cli:install', 'cli:remove', 'cli:installWsl', 'cli:removeWsl']) {
    await expect(handlers.get(channel)?.(null)).rejects.toThrow(
      'Global CLI installation and removal are disabled in the Friends Preview.'
    )
  }

  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Preview uninstall must stop before inspecting the store.
  registerOrcaUninstallHandlers({} as Store)
  for (const channel of [
    'orcaUninstall:getPlan',
    'orcaUninstall:runStep',
    'orcaUninstall:finish'
  ]) {
    expect(() => handlers.get(channel)?.(null)).toThrow(
      'To remove the Friends Preview, quit Orca and delete the extracted app folder.'
    )
  }
  expect(writeGlobal).not.toHaveBeenCalled()
})
