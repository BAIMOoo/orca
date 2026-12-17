import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type * as WslHookInstallPlan from './codex-wsl-hook-install-plan'
import { CodexHookService } from './codex-hook-service-implementation'
import {
  getCodexManagedHookStatusMessage,
  wrapReadablePosixHookCommand
} from '../definitions/codex-hook-definition'
import { computeCodexTrustedHash } from '../../trust/identity/codex-trust-identity'

const guestHome = '/home/fixture/.codex'
const sourcePath = '/home/fixture/.codex/hooks.json'
const target = { runtime: 'wsl', wslDistro: 'OrcaFixture' } as const
const command = wrapReadablePosixHookCommand('/home/fixture/.codex/.orca/agent-hooks/codex-hook.sh')

// Map UNC files to a temporary directory without starting a real distro.
vi.mock('./codex-wsl-hook-install-plan', async (importOriginal) => {
  const actual = await importOriginal<typeof WslHookInstallPlan>()
  return {
    ...actual,
    createCodexWslRuntimeHookInstallPlan: (home: string) => ({
      configPath: join(home, 'hooks.json'),
      tomlPath: join(home, 'config.toml'),
      scriptPath: join(home, '.orca', 'agent-hooks', 'codex-hook.sh'),
      commandScriptPath: '/home/fixture/.codex/.orca/agent-hooks/codex-hook.sh',
      trustConfigPath: sourcePath,
      wslDistro: 'OrcaFixture',
      linuxRuntimeHome: guestHome
    })
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it.each(['refresh', 'launch'] as const)(
  'preserves WSL Codex hook and approval files during friend-edition %s',
  async (entry) => {
    const home = await mkdtemp(join(tmpdir(), 'orca-codex-wsl-preview-'))
    try {
      vi.stubEnv('ORCA_USER_DATA_PATH', join(home, 'user-data'))
      const hooksPath = join(home, 'hooks.json')
      const configPath = join(home, 'config.toml')
      const hooks = JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command }] }] } })
      const hash = computeCodexTrustedHash({
        sourcePath,
        eventLabel: 'stop',
        groupIndex: 0,
        handlerIndex: 0,
        command,
        statusMessage: getCodexManagedHookStatusMessage(command)
      })
      const config = [
        'model = "fixture"',
        '[hooks.state."/home/fixture/.codex/hooks.json:stop:0:0"]',
        'enabled = true',
        `trusted_hash = "${hash}"`,
        ''
      ].join('\n')
      await writeFile(hooksPath, hooks)
      await writeFile(configPath, config)
      const service = new CodexHookService()
      const run = () =>
        entry === 'refresh'
          ? service.refreshRuntimeUserHooksForRuntimeHome(home, target)
          : service.prepareRuntimeHomeForLaunch(home, target, () => false, true)

      vi.stubGlobal('__ORCA_FRIEND__', true)
      await run()
      expect(
        await Promise.all([readFile(hooksPath, 'utf8'), readFile(configPath, 'utf8')])
      ).toEqual([hooks, config])

      vi.stubGlobal('__ORCA_FRIEND__', false)
      await run()
      expect(JSON.parse(await readFile(hooksPath, 'utf8'))).toEqual({ hooks: {} })
      expect(await readFile(configPath, 'utf8')).not.toContain('trusted_hash')
      expect(await readFile(configPath, 'utf8')).toContain('model = "fixture"')
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  }
)
