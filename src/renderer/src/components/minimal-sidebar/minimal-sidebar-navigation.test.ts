import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import type { DashboardAgentRow } from '@/components/dashboard/rows/dashboard-agent-row'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'

const openBotHomeTabSpy = vi.fn<(_bot: Bot) => Promise<boolean>>(() => Promise.resolve(true))
const openBotFromSidebarSpy = vi.fn((_bot: Bot, onOpened: () => void) => {
  onOpened()
  return true
})
const openBotHomePanelFromSidebarSpy = vi.fn((_bot: Bot, onOpened: () => void) => {
  onOpened()
})
const openBotItemSpy = vi.fn()
const openBotSessionSpy = vi.fn()
const openWorkspaceChatRowSpy = vi.fn()
const activateWorktreeAgentPaneSpy = vi.fn()
const activateWorktreeFromSidebarSpy = vi.fn<(...args: unknown[]) => Promise<boolean>>(() =>
  Promise.resolve(true)
)

vi.mock('@/lib/bot-catalog', () => ({
  openBotHomeTab: (bot: Bot) => openBotHomeTabSpy(bot)
}))
vi.mock('@/components/bots/BotRow', () => ({
  openBotFromSidebar: (bot: Bot, cb: () => void) => openBotFromSidebarSpy(bot, cb),
  openBotHomePanelFromSidebar: (bot: Bot, cb: () => void) => openBotHomePanelFromSidebarSpy(bot, cb)
}))
vi.mock('@/components/bots/items/bot-item-open', () => ({
  openBotItem: (bot: Bot, uid: string) => openBotItemSpy(bot, uid)
}))
vi.mock('@/components/bots/bot-session-open', () => ({
  openBotSession: (bot: Bot, chatId: string) => openBotSessionSpy(bot, chatId),
  openWorkspaceChatRow: (bot: Bot, chat: BotChatTreeChat) => openWorkspaceChatRowSpy(bot, chat)
}))
vi.mock('@/components/sidebar/workspace-card/activity/use-worktree-agent-activation', () => ({
  activateWorktreeAgentPane: (...args: unknown[]) => activateWorktreeAgentPaneSpy(...args)
}))
vi.mock('@/lib/workspace/activation/sidebar-worktree-activation', () => ({
  activateWorktreeFromSidebar: (...args: unknown[]) => activateWorktreeFromSidebarSpy(...args)
}))

import { openMinimalSidebarTarget } from './minimal-sidebar-navigation'
import { buildBotSummaries, buildHostScopedBotPreviewFacts } from './minimal-sidebar-bot-summaries'
import {
  buildDeviceDescriptors,
  buildMinimalSidebarRepoIndex,
  computeOfflineHostIds,
  lookupWorktreeRepo,
  resolveWorktreeHostId
} from './minimal-sidebar-devices'
import { pickPendingAgentPane } from './minimal-sidebar-row-classification'
import { collectChildWorktreeIdentities } from './use-minimal-sidebar-hosts'

function makeBot(id: string, hostId: ExecutionHostId, folderWorkspaceId: string): Bot {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal bot fixture for cross-host tests.
  return { id, name: id, hostId, folderWorkspaceId, paused: false } as unknown as Bot
}

function makeFolder(id: string, isUnread = false): FolderWorkspace {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal folder fixture for host-isolation test.
  return { id, name: id, isUnread } as unknown as FolderWorkspace
}

function hexLuminance(hex: string): number {
  const clean = hex.replace('#', '')
  const channels = [0, 2, 4].map((offset) => {
    const srgb = Number.parseInt(clean.slice(offset, offset + 2), 16) / 255
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = hexLuminance(fgHex)
  const l2 = hexLuminance(bgHex)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

function extractCssVar(block: string, varName: string): string {
  const match = new RegExp(`${varName}:\\s*(#[0-9a-fA-F]{6})`).exec(block)
  if (!match) {
    throw new Error(`Missing CSS token ${varName}`)
  }
  return match[1]!
}

describe('minimal-sidebar review regressions (B4-B12)', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('admits target Bot Home before opening closed or run chats on both remote and local hosts (B4)', () => {
    const remoteBot = makeBot('cto', 'runtime:mac-mini', 'fw-shared')
    const localBot = makeBot('cto', 'local', 'fw-shared')
    const closedChat: BotChatTreeChat = {
      chatId: 'c-old',
      title: 'Archived topic',
      origin: 'side',
      live: 'idle',
      lastActiveAt: 100,
      unread: false,
      closed: true,
      running: [],
      runningTotal: 0,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0
    }
    const runChat: BotChatTreeChat = {
      ...closedChat,
      chatId: 'c-run',
      closed: false,
      origin: 'automation',
      run: { automationId: 'auto-1', runId: 'run-1' }
    }

    for (const [bot, chat] of [
      [remoteBot, closedChat],
      [localBot, closedChat],
      [localBot, runChat]
    ] as const) {
      const callOrder: string[] = []
      openBotFromSidebarSpy.mockImplementationOnce((_bot, onOpened) => {
        callOrder.push('admit-home')
        onOpened()
        return true
      })
      openWorkspaceChatRowSpy.mockImplementationOnce(() => {
        callOrder.push('open-chat-row')
      })

      openMinimalSidebarTarget({ kind: 'chat', bot, chat }, () => {
        callOrder.push('after-open')
      })

      expect(callOrder).toEqual(['admit-home', 'open-chat-row', 'after-open'])
      expect(openBotFromSidebarSpy).toHaveBeenLastCalledWith(bot, expect.any(Function))
      expect(openWorkspaceChatRowSpy).toHaveBeenLastCalledWith(bot, chat)
    }
  })

  it('picks the highest-priority pending agent pane and opens it via activateWorktreeAgentPane (B7)', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal DashboardAgentRow fixtures for priority selection.
    const rows = [
      {
        paneKey: 'tab-1:leaf-done',
        tab: { id: 'tab-1' },
        state: 'done',
        entry: { state: 'done', interrupted: true }
      },
      {
        paneKey: 'tab-2:leaf-failed',
        tab: { id: 'tab-2' },
        state: 'done',
        entry: { state: 'done', mainAgent: { state: 'done', outcome: 'failure' } }
      },
      {
        paneKey: 'subagent:child',
        activationPaneKey: 'tab-3:leaf-perm',
        tab: { id: 'tab-3' },
        state: 'blocked',
        entry: { state: 'blocked' }
      }
    ] as unknown as DashboardAgentRow[]

    const picked = pickPendingAgentPane(rows)
    expect(picked).toEqual({ tabId: 'tab-3', paneKey: 'tab-3:leaf-perm' })

    const onAfterOpen = vi.fn()
    openMinimalSidebarTarget(
      {
        kind: 'worktree',
        worktreeId: 'repo::wt-1',
        hostId: 'ssh:prod-box',
        agentPane: picked
      },
      onAfterOpen
    )

    expect(activateWorktreeAgentPaneSpy).toHaveBeenCalledWith(
      'repo::wt-1',
      'tab-3',
      'tab-3:leaf-perm',
      'ssh:prod-box',
      { revealInSidebar: false }
    )
    expect(activateWorktreeFromSidebarSpy).not.toHaveBeenCalled()
    expect(onAfterOpen).toHaveBeenCalledTimes(1)
  })

  it('resolves legacy SSH worktrees, paired-HUB nested SSH repos, and isolates same-ID repos across hosts (B5 + B12)', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Repo fixtures for cross-host repo index.
    const repos = [
      { id: 'repo-ssh', displayName: 'Prod API', connectionId: 'prod-box' },
      { id: 'repo-twin', displayName: 'Local Orca', executionHostId: 'local' },
      { id: 'repo-twin', displayName: 'Remote Orca', executionHostId: 'runtime:mac-mini' },
      { id: 'repo-hub', displayName: 'Hub Local', executionHostId: 'runtime:hub-1' },
      {
        id: 'repo-hub',
        displayName: 'Hub Nested SSH',
        executionHostId: 'runtime:hub-1',
        connectionId: 'ssh-node-a'
      },
      { id: 'repo-hub-only', displayName: 'Hub Runtime Repo', executionHostId: 'runtime:hub-2' }
    ] as unknown as Repo[]

    const repoIndex = buildMinimalSidebarRepoIndex(repos)

    expect(resolveWorktreeHostId({ hostId: undefined, repoId: 'repo-ssh' }, repoIndex)).toBe(
      'ssh:prod-box'
    )
    expect(
      lookupWorktreeRepo({ hostId: 'local', repoId: 'repo-twin' }, 'local', repoIndex)?.displayName
    ).toBe('Local Orca')
    expect(
      lookupWorktreeRepo(
        { hostId: 'runtime:mac-mini', repoId: 'repo-twin' },
        'runtime:mac-mini',
        repoIndex
      )?.displayName
    ).toBe('Remote Orca')
    // B12: paired HUB SSH worktrees keep ssh:* hostId while repo records live under runtime:<hub>.
    expect(
      lookupWorktreeRepo(
        { hostId: 'ssh:ssh-node-a', repoId: 'repo-hub', runtimeOwnerEnvironmentId: 'hub-1' },
        'ssh:ssh-node-a',
        repoIndex
      )?.displayName
    ).toBe('Hub Nested SSH')
    expect(
      lookupWorktreeRepo(
        { hostId: 'ssh:ssh-node-b', repoId: 'repo-hub-only', runtimeOwnerEnvironmentId: 'hub-2' },
        'ssh:ssh-node-b',
        repoIndex
      )?.displayName
    ).toBe('Hub Runtime Repo')
    expect(
      lookupWorktreeRepo(
        { hostId: 'ssh:ssh-node-b', repoId: 'repo-hub-only', runtimeOwnerEnvironmentId: 'hub-1' },
        'ssh:ssh-node-b',
        repoIndex
      )
    ).toBeUndefined()
  })

  it('isolates child lineage and bot home statuses across hosts sharing identical IDs (B6)', () => {
    const repoIndex = buildMinimalSidebarRepoIndex([])
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal twin worktree fixtures on local vs remote host.
    const localWt = {
      id: 'repo::twin',
      repoId: 'r1',
      hostId: 'local',
      instanceId: 'inst-1'
    } as unknown as Worktree
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal twin worktree fixture on remote host.
    const remoteWt = {
      id: 'repo::twin',
      repoId: 'r1',
      hostId: 'runtime:mac-mini',
      instanceId: 'inst-1'
    } as unknown as Worktree

    const children = collectChildWorktreeIdentities({
      childrenByParent: new Map(),
      worktreeLineageById: {
        'repo::twin': {
          worktreeId: 'repo::twin',
          worktreeInstanceId: 'inst-1',
          parentWorktreeId: 'repo::parent',
          parentWorktreeInstanceId: 'inst-parent',
          origin: 'manual',
          capture: { source: 'manual-action', confidence: 'explicit' },
          createdAt: 1
        }
      },
      workspaceLineageByChildKey: {},
      allWorktrees: [localWt, remoteWt],
      repoIndex
    })

    expect(children.has(composeWorktreeHostIdentity('local', 'repo::twin'))).toBe(true)
    expect(children.has(composeWorktreeHostIdentity('runtime:mac-mini', 'repo::twin'))).toBe(false)

    const localBot = makeBot('cto', 'local', 'fw-shared')
    const remoteBot = makeBot('cto', 'runtime:mac-mini', 'fw-shared')
    const previews = buildHostScopedBotPreviewFacts({
      pairs: [
        { bot: localBot, home: makeFolder('fw-shared', false) },
        { bot: remoteBot, home: makeFolder('fw-shared', false) }
      ],
      statusWorkersByHome: [[], []],
      statusByWorktreeIdentity: new Map([
        [composeWorktreeHostIdentity('local', 'folder:fw-shared'), 'inactive'],
        [composeWorktreeHostIdentity('runtime:mac-mini', 'folder:fw-shared'), 'permission']
      ]),
      repoIndex
    })

    expect(previews.get(botRefKey(localBot))?.status).toBe('inactive')
    expect(previews.get(botRefKey(remoteBot))?.status).toBe('permission')

    // N3: child worker permission rolls into fallbackStatus (for Bots group dot) without polluting homeStatus.
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal worker worktree fixture.
    const workerWt = { id: 'repo::worker-1', repoId: 'r1', hostId: 'local' } as unknown as Worktree
    const workerPreviews = buildHostScopedBotPreviewFacts({
      pairs: [{ bot: localBot, home: makeFolder('fw-shared', false) }],
      statusWorkersByHome: [[workerWt]],
      statusByWorktreeIdentity: new Map([
        [composeWorktreeHostIdentity('local', 'folder:fw-shared'), 'inactive'],
        [composeWorktreeHostIdentity('local', 'repo::worker-1'), 'permission']
      ]),
      repoIndex
    })
    const [summary] = buildBotSummaries({
      orderedBots: [localBot],
      botMetaSnapshot: '0:0:0',
      previewByBotKey: workerPreviews,
      activeSelection: {
        activeWorktreeId: null,
        activeWorkspaceExecutionHostId: null,
        activeSessionId: null,
        activeSessionWorkspaceId: null,
        activeSessionHostId: null
      },
      hostLabels: new Map(),
      localDeviceLabel: 'Local',
      offlineHostIds: new Set()
    })
    expect(summary?.fallbackStatus).toBe('needs_you')
    expect(summary?.homeStatus).toBe('idle')
  })

  it('lists configured direct SSH targets with zero worktrees and tracks live SSH connection status (B8)', () => {
    const sshTargetLabels = new Map<string, string>([
      ['prod-box', 'Prod SSH'],
      ['staging-box', 'Staging SSH'],
      ['runtime-ssh-internal', 'Hidden VM'],
      ['machine-internal', 'Hidden Machine']
    ])
    const sshConnectionStates = new Map([
      ['prod-box', { status: 'connected' as const }],
      ['staging-box', { status: 'disconnected' as const }]
    ])

    const offlineHostIds = computeOfflineHostIds({
      distinctHostIds: ['local', 'ssh:prod-box', 'ssh:staging-box'],
      isRuntimeDisconnected: () => false,
      isBotHostOffline: () => false,
      sshConnectionStates
    })
    expect(offlineHostIds.has('ssh:prod-box')).toBe(false)
    expect(offlineHostIds.has('ssh:staging-box')).toBe(true)

    const descriptors = buildDeviceDescriptors({
      environments: [],
      sshTargetLabels,
      bots: [],
      worktrees: [],
      repoIndex: buildMinimalSidebarRepoIndex([]),
      hostLabels: new Map(),
      offlineHostIds,
      localDeviceLabel: 'Local'
    })

    expect(descriptors.map((d) => ({ id: d.id, label: d.label, online: d.online }))).toEqual([
      { id: 'local', label: 'Local', online: true },
      { id: 'ssh:prod-box', label: 'Prod SSH', online: true },
      { id: 'ssh:staging-box', label: 'Staging SSH', online: false }
    ])
  })

  it('meets WCAG 1.4.3 AA (>= 4.5:1) contrast for light/dark muted, faint, and offline device pills without low opacity (B10)', () => {
    const css = readFileSync(resolve(__dirname, 'minimal-sidebar.css'), 'utf8')
    const [lightBlock, darkBlock] = css.split('.dark .orca-ms-root')
    if (!lightBlock || !darkBlock) {
      throw new Error('Expected light and dark token blocks in minimal-sidebar.css')
    }

    const offlinePillRule = /\.orca-ms-dev-pill\.is-offline\s*\{([^}]*)\}/.exec(css)?.[1]
    expect(offlinePillRule).toBeDefined()
    expect(offlinePillRule).not.toContain('opacity')
    expect(offlinePillRule).toContain('--ms-offline')

    const offlineDotRule = /\.orca-ms-dev-dot\.is-off\s*\{([^}]*)\}/.exec(css)?.[1]
    expect(offlineDotRule).toContain('background: transparent')
    expect(offlineDotRule).toContain('border:')

    const lightSidebar = extractCssVar(lightBlock, '--ms-sidebar')
    const lightCanvas = extractCssVar(lightBlock, '--ms-canvas')
    const lightFaint = extractCssVar(lightBlock, '--ms-faint')
    const lightMuted = extractCssVar(lightBlock, '--ms-muted')
    const lightOffline = extractCssVar(lightBlock, '--ms-offline')
    expect(contrastRatio(lightFaint, lightSidebar)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(lightFaint, lightCanvas)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(lightMuted, lightSidebar)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(lightOffline, lightSidebar)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(lightOffline, lightCanvas)).toBeGreaterThanOrEqual(4.5)

    const darkSidebar = extractCssVar(darkBlock, '--ms-sidebar')
    const darkCanvas = extractCssVar(darkBlock, '--ms-canvas')
    const darkSelected = extractCssVar(darkBlock, '--ms-selected-bg')
    const darkFaint = extractCssVar(darkBlock, '--ms-faint')
    const darkMuted = extractCssVar(darkBlock, '--ms-muted')
    const darkOffline = extractCssVar(darkBlock, '--ms-offline')
    expect(contrastRatio(darkFaint, darkSidebar)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(darkFaint, darkCanvas)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(darkFaint, darkSelected)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(darkMuted, darkSelected)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(darkOffline, darkSidebar)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(darkOffline, darkCanvas)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(darkOffline, darkSelected)).toBeGreaterThanOrEqual(4.5)
  })
})
