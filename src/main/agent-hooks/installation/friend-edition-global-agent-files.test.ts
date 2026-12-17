import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { reconcileClaudeAgentViewConfig } from '../../claude/agent-view/agent-view-config'
import { installClaudeAgentView } from '../../claude/agent-view/agent-view-install'
import { ensureClaudeAgentViewPluginAsync } from '../../claude/agent-view/agent-view-plugin'
import { ClaudeAgentViewService } from '../../claude/agent-view/agent-view-service'
import { refreshInstalledOpenCodeStatusPlugins } from '../../opencode/status-hooks/opencode-status-plugin-startup-refresh'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it.each(['reconcile', 'prepareProfile'] as const)(
  'preserves installed Claude bindings and ownership markers during preview %s',
  async (entry) => {
    const root = await mkdtemp(join(tmpdir(), 'orca-claude-preview-'))
    try {
      const globalDir = join(root, 'global')
      const dir = entry === 'reconcile' ? globalDir : join(root, 'profile')
      await mkdir(dir)
      installClaudeAgentView(join(dir, 'settings.json'))
      const snapshot = () =>
        Promise.all([
          readFile(join(dir, 'keybindings.json'), 'utf8'),
          readFile(join(dir, 'orca-agent-view.json'), 'utf8')
        ])
      const original = await snapshot()
      vi.stubEnv('CLAUDE_CONFIG_DIR', globalDir)
      const service = new ClaudeAgentViewService(root, {
        reconcileConfig: reconcileClaudeAgentViewConfig,
        ensurePlugin: ensureClaudeAgentViewPluginAsync,
        listProfiles: async () => [],
        loginEnv: async () => ({ CLAUDE_CONFIG_DIR: globalDir }),
        claudeOnPath: async () => true
      })
      const reconcile = () => service.reconcile({ agentStatusHooksEnabled: false })
      if (entry === 'prepareProfile') {
        await reconcile()
      }
      const run = entry === 'reconcile' ? reconcile : () => service.prepareProfile(dir)

      vi.stubGlobal('__ORCA_FRIEND__', true)
      await run()
      expect(await snapshot()).toEqual(original)

      vi.stubGlobal('__ORCA_FRIEND__', false)
      await run()
      expect(JSON.parse((await snapshot())[0]).bindings).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
)

it('keeps both installed global OpenCode plugins byte-identical during preview startup refresh', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-opencode-preview-'))
  try {
    vi.stubEnv('XDG_CONFIG_HOME', root)
    const pluginsDir = join(root, 'opencode', 'plugins')
    await mkdir(pluginsDir, { recursive: true })
    const plugins = ['orca-opencode-status.js', 'orca-opencode2-status.js'].map((name) =>
      join(pluginsDir, name)
    )
    const installed = '// Installed status plugin\n'
    await Promise.all(plugins.map((path) => writeFile(path, installed)))

    vi.stubGlobal('__ORCA_FRIEND__', true)
    refreshInstalledOpenCodeStatusPlugins({ agentStatusHooksEnabled: true })
    for (const path of plugins) {
      expect(await readFile(path, 'utf8')).toBe(installed)
    }

    vi.stubGlobal('__ORCA_FRIEND__', false)
    refreshInstalledOpenCodeStatusPlugins({ agentStatusHooksEnabled: true })
    for (const path of plugins) {
      expect(await readFile(path, 'utf8')).not.toBe(installed)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
