import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as BotHostsModule from '@/lib/bot-hosts'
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
const openBotItemSpy = vi.fn()
const openBotChatTabSpy = vi.fn<(_bot: Bot, _chatId: string) => Promise<boolean>>(() =>
  Promise.resolve(true)
)
const openWorkspaceChatRowSpy = vi.fn()
const activateWorktreeAgentPaneSpy = vi.fn()
const activateAndRevealWorkspaceSpy = vi.fn<(...args: unknown[]) => boolean>(() => true)
const activateTabSpy = vi.fn()
const activateAiVaultStructuredSessionSpy = vi.fn<(...args: unknown[]) => Promise<boolean>>(() =>
  Promise.resolve(true)
)
const launchAgentInNewTabWithOutcomeSpy = vi.fn<(...args: unknown[]) => unknown>(
  (args: unknown) => {
    if (
      typeof args === 'object' &&
      args !== null &&
      'beforeSurfaceOpen' in args &&
      typeof args.beforeSurfaceOpen === 'function'
    ) {
      args.beforeSurfaceOpen({ kind: 'host-published' })
    }
    return {
      surface: { kind: 'local-chat', tabId: 'tab-new' },
      pasteDraftAfterLaunch: false
    }
  }
)
const callBotRpcSpy = vi.fn<(...args: unknown[]) => Promise<unknown>>(() => Promise.resolve({}))
const setWorkspaceUnreadByUserSpy = vi.fn()
const acknowledgeAgentsSpy = vi.fn()

vi.mock('@/store/index', () => ({
  useAppStore: {
    getState: () => ({
      activeView: 'terminal',
      activeWorktreeId: 'other-wt',
      activeWorkspaceExecutionHostId: 'local',
      settings: { defaultTuiAgent: 'claude' },
      agentLaunchPreferencesByWorktree: {},
      activateTab: (...args: unknown[]) => {
        activateTabSpy(...args)
      },
      setWorkspaceUnreadByUser: (...args: unknown[]) => {
        setWorkspaceUnreadByUserSpy(...args)
      },
      acknowledgeAgents: (...args: unknown[]) => {
        acknowledgeAgentsSpy(...args)
      }
    })
  }
}))
vi.mock('@/lib/bot-catalog', () => ({
  openBotHomeTab: (bot: Bot) => openBotHomeTabSpy(bot)
}))
vi.mock('@/lib/bot-hosts', async (importOriginal) => {
  const actual = await importOriginal<typeof BotHostsModule>()
  return {
    ...actual,
    callBotRpc: (...args: unknown[]) => callBotRpcSpy(...args)
  }
})
vi.mock('@/components/bots/BotRow', () => ({
  openBotFromSidebar: (bot: Bot, cb: () => void) => openBotFromSidebarSpy(bot, cb)
}))
vi.mock('@/components/bots/items/bot-item-open', () => ({
  openBotItem: (bot: Bot, uid: string) => openBotItemSpy(bot, uid)
}))
vi.mock('@/components/bots/bot-session-open', () => ({
  openBotChatTab: (bot: Bot, chatId: string) => openBotChatTabSpy(bot, chatId),
  openWorkspaceChatRow: (bot: Bot, chat: BotChatTreeChat) => openWorkspaceChatRowSpy(bot, chat)
}))
vi.mock('@/components/sidebar/workspace-card/activity/use-worktree-agent-activation', () => ({
  activateWorktreeAgentPane: (...args: unknown[]) => activateWorktreeAgentPaneSpy(...args)
}))
vi.mock('@/lib/workspace/activation/worktree-activation', () => ({
  activateAndRevealWorkspace: (...args: unknown[]) => activateAndRevealWorkspaceSpy(...args)
}))
vi.mock('@/lib/agent-session/open/activate-ai-vault-structured-session', () => ({
  activateAiVaultStructuredSession: (...args: unknown[]) =>
    activateAiVaultStructuredSessionSpy(...args)
}))
vi.mock('@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab', () => ({
  launchAgentInNewTabWithOutcome: (...args: unknown[]) => launchAgentInNewTabWithOutcomeSpy(...args)
}))
vi.mock('@/runtime/agent-launch-settings/use-host-agent-launch-preferences', () => ({
  readAgentLaunchPreferencesForWorktree: () => ({ defaultTuiAgent: 'claude' })
}))

import {
  launchNewProjectSession,
  openMinimalSidebarAttributedItem,
  openMinimalSidebarTarget
} from './minimal-sidebar-navigation'
import { buildBotSummaries, buildHostScopedBotPreviewFacts } from './minimal-sidebar-bot-summaries'
import {
  buildDeviceDescriptors,
  buildMinimalSidebarRepoIndex,
  computeOfflineHostIds,
  lookupWorktreeRepo,
  resolveWorktreeHostId
} from './minimal-sidebar-devices'
import { pickPendingAgentPane } from './minimal-sidebar-row-classification'

function makeBot(
  id: string,
  hostId: ExecutionHostId,
  folderWorkspaceId: string,
  extra: Partial<Bot> = {}
): Bot {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal bot fixture for cross-host tests.
  return {
    id,
    name: id,
    hostId,
    folderWorkspaceId,
    paused: false,
    chatSessionId: null,
    ...extra
  } as unknown as Bot
}

function makeFolder(id: string, isUnread = false): FolderWorkspace {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal folder fixture for host-isolation test.
  return { id, name: id, isUnread } as unknown as FolderWorkspace
}

type Rgb = readonly [number, number, number]

function parseHexColor(hex: string): Rgb {
  const clean = hex.replace('#', '')
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16)
  ]
}

function mixRgb(left: Rgb, right: Rgb, leftPercent: number): Rgb {
  const weight = leftPercent / 100
  return [
    left[0] * weight + right[0] * (1 - weight),
    left[1] * weight + right[1] * (1 - weight),
    left[2] * weight + right[2] * (1 - weight)
  ]
}

function rgbLuminance([r, g, b]: Rgb): number {
  const linear = [r, g, b].map((channel) => {
    const srgb = channel / 255
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!
}

function contrastRatioRgb(fg: Rgb, bg: Rgb): number {
  const l1 = rgbLuminance(fg)
  const l2 = rgbLuminance(bg)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

function parseCssVars(block: string): Record<string, string> {
  const result: Record<string, string> = {}
  const pattern = /(--[a-z0-9-]+):\s*([^;]+);/gi
  for (const match of block.matchAll(pattern)) {
    result[match[1]!] = match[2]!.replace(/\s+/g, ' ').trim()
  }
  return result
}

function splitTopLevelArgs(input: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]
    if (ch === '(') {
      depth += 1
    } else if (ch === ')') {
      depth -= 1
    } else if (ch === ',' && depth === 0) {
      parts.push(input.slice(start, i).trim())
      start = i + 1
    }
  }
  parts.push(input.slice(start).trim())
  return parts
}

function resolveCssRgb(expr: string, tokens: Record<string, string>, depth = 0): Rgb {
  if (depth > 12) {
    throw new Error(`Circular CSS var resolution for ${expr}`)
  }
  const trimmed = expr.trim()
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed)) {
    return parseHexColor(trimmed)
  }
  if (trimmed.startsWith('var(') && trimmed.endsWith(')')) {
    const [varName, fallback] = splitTopLevelArgs(trimmed.slice(4, -1))
    if (varName && tokens[varName] !== undefined) {
      return resolveCssRgb(tokens[varName], tokens, depth + 1)
    }
    if (fallback) {
      return resolveCssRgb(fallback, tokens, depth + 1)
    }
    throw new Error(`Unresolved CSS var ${trimmed}`)
  }
  if (trimmed.startsWith('color-mix(') && trimmed.endsWith(')')) {
    const [, first, second] = splitTopLevelArgs(trimmed.slice(10, -1))
    if (!first || !second) {
      throw new Error(`Invalid color-mix ${trimmed}`)
    }
    const pctMatch = /(.*)\s+(\d+(?:\.\d+)?)%$/.exec(first)
    if (!pctMatch) {
      throw new Error(`Expected percentage on first color-mix arg: ${first}`)
    }
    return mixRgb(
      resolveCssRgb(pctMatch[1]!, tokens, depth + 1),
      resolveCssRgb(second, tokens, depth + 1),
      Number.parseFloat(pctMatch[2]!)
    )
  }
  throw new Error(`Unsupported CSS color expression: ${trimmed}`)
}

describe('minimal-sidebar navigation, device bar auto-hide & WCAG AA contrast (Invariants 1, 5)', () => {
  afterEach(() => {
    vi.clearAllMocks()
    openBotHomeTabSpy.mockResolvedValue(true)
    activateAiVaultStructuredSessionSpy.mockResolvedValue(true)
  })

  it('never imports activateWorktreeFromSidebar, opens sessions via exact pane, restores closed sessions via AI Vault, and launches one-click project chats (Invariant 1)', async () => {
    const navSource = readFileSync(resolve(__dirname, 'minimal-sidebar-navigation.ts'), 'utf8')
    const navCode = navSource.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
    expect(navCode).not.toContain('activateWorktreeFromSidebar')
    expect(navCode).not.toContain('reseedEmptiedWorkspace')
    expect(navCode).not.toContain('sidebar-worktree-activation')

    // 1. Active session row focuses exact pane directly.
    const onAfterOpen = vi.fn()
    openMinimalSidebarTarget(
      {
        kind: 'session',
        worktreeId: 'repo::wt-1',
        hostId: 'ssh:prod-box',
        tabId: 'tab-3',
        paneKey: 'chat:sess-3',
        sessionId: 'sess-3',
        isStructuredChat: true
      },
      onAfterOpen
    )
    expect(activateWorktreeAgentPaneSpy).toHaveBeenCalledWith(
      'repo::wt-1',
      'tab-3',
      'chat:sess-3',
      'ssh:prod-box',
      { revealInSidebar: false }
    )
    expect(onAfterOpen).toHaveBeenCalledTimes(1)

    // 2. Closed session in Settled drawer restores original history via AI Vault (never creates blank chat).
    onAfterOpen.mockClear()
    const onOpened = vi.fn()
    openMinimalSidebarTarget(
      {
        kind: 'closed_session',
        sessionId: 'sess-old-9',
        workspaceId: 'repo::wt-1',
        hostId: 'runtime:sih-d-2114',
        agent: 'claude'
      },
      onAfterOpen,
      onOpened
    )
    await Promise.resolve()
    expect(activateAiVaultStructuredSessionSpy).toHaveBeenCalledWith({
      structuredSession: { workspaceId: 'repo::wt-1', sessionId: 'sess-old-9' },
      agent: 'claude',
      executionHostId: 'runtime:sih-d-2114'
    })
    expect(onOpened).toHaveBeenCalledTimes(1)
    expect(onAfterOpen).toHaveBeenCalledTimes(1)

    // 3. Project header hover '+' switches active workspace cleanly (B4) and launches new chat directly in Project primary directory.
    onAfterOpen.mockClear()
    activateAndRevealWorkspaceSpy.mockClear()
    activateTabSpy.mockClear()
    launchNewProjectSession(
      { primaryWorktreeId: 'folder:dm', hostId: 'runtime:sih-d-2114' },
      onAfterOpen
    )
    expect(activateAndRevealWorkspaceSpy).toHaveBeenCalledWith('folder:dm', {
      executionHostId: 'runtime:sih-d-2114',
      providesInitialSurface: true,
      revealInSidebar: false
    })
    expect(launchAgentInNewTabWithOutcomeSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        agent: 'claude',
        worktreeId: 'folder:dm',
        requestedSurface: 'chat',
        selectedExecutionHostId: 'runtime:sih-d-2114',
        workspaceExecutionHostId: 'runtime:sih-d-2114',
        requestId: expect.any(String)
      })
    )
    expect(activateTabSpy).toHaveBeenCalledWith('tab-new', { worktreeId: 'folder:dm' })
    expect(onAfterOpen).toHaveBeenCalledTimes(1)

    // 4. Clicking an attributed BotItem in HoverPeek admits Bot home then opens item detail.
    const bot = makeBot('cto', 'local', 'fw-cto')
    onAfterOpen.mockClear()
    openMinimalSidebarAttributedItem(bot, 'item-uid-7', onAfterOpen)
    expect(openBotFromSidebarSpy).toHaveBeenCalledWith(bot, expect.any(Function))
    expect(openBotItemSpy).toHaveBeenCalledWith(bot, 'item-uid-7')
    expect(onAfterOpen).toHaveBeenCalledTimes(1)
  })

  it('reopens closed/live Bot Topics via openBotChatTab with rollback on failure (B13/B19) and routes terminal runs via openWorkspaceChatRow', async () => {
    const remoteBot = makeBot('cto', 'runtime:mac-mini', 'fw-shared')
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
    const onTopicOpened = vi.fn()
    const onTopicAfter = vi.fn()
    openBotChatTabSpy.mockResolvedValueOnce(true)
    openMinimalSidebarTarget(
      { kind: 'chat', bot: remoteBot, chat: closedChat },
      onTopicAfter,
      onTopicOpened
    )
    await Promise.resolve()
    expect(openBotChatTabSpy).toHaveBeenCalledWith(remoteBot, 'c-old')
    expect(openWorkspaceChatRowSpy).not.toHaveBeenCalled()
    expect(onTopicOpened).toHaveBeenCalledTimes(1)
    expect(onTopicAfter).toHaveBeenCalledTimes(1)

    // Failed async Topic open fires onCancelled so viewed protection rolls back (B13).
    const onTopicCancelled = vi.fn()
    openBotChatTabSpy.mockResolvedValueOnce(false)
    openMinimalSidebarTarget(
      { kind: 'chat', bot: remoteBot, chat: { ...closedChat, closed: false } },
      vi.fn(),
      vi.fn(),
      onTopicCancelled
    )
    await Promise.resolve()
    expect(onTopicCancelled).toHaveBeenCalledTimes(1)

    // Terminal run chat without structured conversation still routes through openWorkspaceChatRow.
    const runChat: BotChatTreeChat = {
      ...closedChat,
      chatId: 'c-run',
      closed: false,
      run: { automationId: 'auto-1', runId: 'run-1' }
    }
    openMinimalSidebarTarget({ kind: 'chat', bot: remoteBot, chat: runChat }, vi.fn())
    expect(openBotFromSidebarSpy).toHaveBeenCalledWith(remoteBot, expect.any(Function))
    expect(openWorkspaceChatRowSpy).toHaveBeenCalledWith(remoteBot, runChat)

    const onCancelled = vi.fn()
    const onAfterOpen = vi.fn()
    openBotHomeTabSpy.mockResolvedValueOnce(false)
    openMinimalSidebarTarget(
      { kind: 'bot_home', bot: remoteBot },
      onAfterOpen,
      vi.fn(),
      onCancelled
    )
    await Promise.resolve()
    expect(onCancelled).toHaveBeenCalledTimes(1)
    expect(onAfterOpen).not.toHaveBeenCalled()
  })

  it('ignores interrupted panes in pickPendingAgentPane and prioritizes blocked > failed (Invariant 3)', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal DashboardAgentRow fixtures for priority selection.
    const rows = [
      {
        paneKey: 'tab-1:leaf-stop',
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

    expect(pickPendingAgentPane([rows[0]!])).toBeUndefined()
    expect(pickPendingAgentPane(rows)).toEqual({ tabId: 'tab-3', paneKey: 'tab-3:leaf-perm' })
  })

  it('auto-hides offline 0-project SSH config aliases like git-kk.r, reveals them on connect/project/unhide, and applies local/paired aliases (Invariant 5)', () => {
    const sshTargetLabels = new Map<string, string>([
      ['git-kk-id', 'git-kk.r'],
      ['prod-box', 'Prod SSH'],
      ['runtime-ssh-internal', 'Hidden VM']
    ])
    const sshConfigTargetIds = new Set(['git-kk-id'])
    const sshConnectionStates = new Map([
      ['git-kk-id', { status: 'disconnected' as const }],
      ['prod-box', { status: 'connected' as const }]
    ])

    const offlineHostIds = computeOfflineHostIds({
      distinctHostIds: ['local', 'ssh:git-kk-id', 'ssh:prod-box'],
      isRuntimeDisconnected: () => false,
      isBotHostOffline: () => false,
      sshConnectionStates
    })
    expect(offlineHostIds.has('ssh:git-kk-id')).toBe(true)
    expect(offlineHostIds.has('ssh:prod-box')).toBe(false)

    // 1. Default: offline 0-project SSH config alias `git-kk.r` is auto-hidden into `hidden`.
    const initial = buildDeviceDescriptors({
      environments: [
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal runtime environment fixture.
        { id: 'env-1', name: 'Office PC' } as never
      ],
      sshTargetLabels,
      sshConfigTargetIds,
      repos: [],
      folders: [],
      bots: [],
      worktrees: [],
      repoIndex: buildMinimalSidebarRepoIndex([]),
      hostLabels: new Map([['runtime:env-1', 'Office PC']]),
      offlineHostIds,
      localDeviceLabel: 'Local',
      deviceAliases: { local: 'SIH-D-2114', 'runtime:env-1': 'Desk Rig', 'ssh:prod-box': 'Ignored' }
    })

    expect(
      initial.visible.map((d) => ({ id: d.id, label: d.label, hasAlias: d.hasAlias }))
    ).toEqual([
      { id: 'local', label: 'SIH-D-2114', hasAlias: true },
      { id: 'runtime:env-1', label: 'Desk Rig', hasAlias: true },
      // SSH target ignores local deviceAliases (uses native ssh.updateTarget instead).
      { id: 'ssh:prod-box', label: 'Prod SSH', hasAlias: false }
    ])
    expect(initial.hidden).toEqual([
      expect.objectContaining({
        id: 'ssh:git-kk-id',
        label: 'git-kk.r',
        hiddenReason: 'auto-ssh-config'
      })
    ])

    // 2. When `git-kk.r` connects (not offline), it surfaces automatically!
    const connected = buildDeviceDescriptors({
      environments: [],
      sshTargetLabels,
      sshConfigTargetIds,
      repos: [],
      folders: [],
      bots: [],
      worktrees: [],
      repoIndex: buildMinimalSidebarRepoIndex([]),
      hostLabels: new Map(),
      offlineHostIds: new Set(),
      localDeviceLabel: 'Local'
    })
    expect(connected.visible.some((d) => d.id === 'ssh:git-kk-id')).toBe(true)
    expect(connected.hidden).toEqual([])

    // 3. When a Project exists on `git-kk.r`, it surfaces even while offline!
    const withProject = buildDeviceDescriptors({
      environments: [],
      sshTargetLabels,
      sshConfigTargetIds,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal SSH Repo fixture.
      repos: [{ id: 'r1', displayName: 'git-repo', connectionId: 'git-kk-id' } as unknown as Repo],
      folders: [],
      bots: [],
      worktrees: [],
      repoIndex: buildMinimalSidebarRepoIndex([]),
      hostLabels: new Map(),
      offlineHostIds,
      localDeviceLabel: 'Local'
    })
    expect(withProject.visible.some((d) => d.id === 'ssh:git-kk-id')).toBe(true)

    // 4. When user explicitly restores `git-kk.r` (`unhiddenHostIds`), it stays visible!
    const unhidden = buildDeviceDescriptors({
      environments: [],
      sshTargetLabels,
      sshConfigTargetIds,
      repos: [],
      folders: [],
      bots: [],
      worktrees: [],
      repoIndex: buildMinimalSidebarRepoIndex([]),
      hostLabels: new Map(),
      offlineHostIds,
      localDeviceLabel: 'Local',
      unhiddenHostIds: ['ssh:git-kk-id']
    })
    expect(unhidden.visible.some((d) => d.id === 'ssh:git-kk-id')).toBe(true)
    expect(unhidden.hidden).toEqual([])
  })

  it('resolves legacy SSH worktrees, paired-HUB nested SSH repos, and isolates bot home statuses across hosts', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Repo fixtures for cross-host repo index.
    const repos = [
      { id: 'repo-ssh', displayName: 'Prod API', connectionId: 'prod-box' },
      { id: 'repo-twin', displayName: 'Local Orca', executionHostId: 'local' },
      { id: 'repo-twin', displayName: 'Remote Orca', executionHostId: 'runtime:mac-mini' },
      {
        id: 'repo-hub',
        displayName: 'Hub Nested SSH',
        executionHostId: 'runtime:hub-1',
        connectionId: 'ssh-node-a'
      }
    ] as unknown as Repo[]

    const repoIndex = buildMinimalSidebarRepoIndex(repos)
    expect(resolveWorktreeHostId({ hostId: undefined, repoId: 'repo-ssh' }, repoIndex)).toBe(
      'ssh:prod-box'
    )
    expect(
      lookupWorktreeRepo(
        { hostId: 'ssh:ssh-node-a', repoId: 'repo-hub', runtimeOwnerEnvironmentId: 'hub-1' },
        'ssh:ssh-node-a',
        repoIndex
      )?.displayName
    ).toBe('Hub Nested SSH')

    const localBot = makeBot('cto', 'local', 'fw-shared')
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
        selectedTabId: null,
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

  it('derives all surfaces from Orca native theme tokens and meets WCAG AA (>= 4.5:1) over Orca light/dark themes', () => {
    const css = readFileSync(resolve(__dirname, 'minimal-sidebar.css'), 'utf8')
    const mainCss = readFileSync(resolve(__dirname, '../../assets/main.css'), 'utf8')

    const lightRootBlock = /\.orca-ms-root\s*\{([^}]*)\}/.exec(css)?.[1]
    const darkRootBlock = /\.dark \.orca-ms-root\s*\{([^}]*)\}/.exec(css)?.[1]
    const peekBlock = /\.orca-ms-peek\s*\{([^}]*)\}/.exec(css)?.[1]
    const darkPeekBlock = /\.dark \.orca-ms-peek\s*\{([^}]*)\}/.exec(css)?.[1]
    const topicIndentBlock = /\.orca-ms-bot-topics\s*\{([^}]*)\}/.exec(css)?.[1]
    const hiddenSearchFocusBlock = /\.orca-ms-hidden-dev-search:focus-within\s*\{([^}]*)\}/.exec(
      css
    )?.[1]
    if (!lightRootBlock || !darkRootBlock || !peekBlock || !darkPeekBlock || !topicIndentBlock) {
      throw new Error('Expected core CSS blocks in minimal-sidebar.css')
    }

    // B24: Topic net left indent relative to Home Chat = margin-left + border-left + padding-left strictly within 10-12px.
    const marginLeftPx = Number(/margin:\s*[^;]*\s(\d+)px;/.exec(topicIndentBlock)?.[1] ?? 0)
    const paddingLeftPx = Number(/padding-left:\s*(\d+)px;/.exec(topicIndentBlock)?.[1] ?? 0)
    const borderLeftPx = Number(/border-left:\s*(\d+)px/.exec(topicIndentBlock)?.[1] ?? 0)
    const netTopicIndentPx = marginLeftPx + paddingLeftPx + borderLeftPx
    expect(netTopicIndentPx).toBeGreaterThanOrEqual(10)
    expect(netTopicIndentPx).toBeLessThanOrEqual(12)

    // B26: Portal .orca-ms-peek defines self-contained --mo-* & --ms-focus-ring outside .orca-ms-root, and hidden search defines :focus-within ring.
    expect(hiddenSearchFocusBlock).toBeTruthy()
    expect(hiddenSearchFocusBlock).toContain('border-color')
    for (const block of [peekBlock, darkPeekBlock]) {
      expect(block).toContain('--ms-focus-ring')
      expect(block).toContain('--mo-yellow')
      expect(block).toContain('--mo-red')
      expect(block).toContain('--mo-blue')
      expect(block).toContain('--mo-green')
    }

    const compactLightRoot = lightRootBlock.replace(/\s+/g, '')
    const compactDarkRoot = darkRootBlock.replace(/\s+/g, '')
    const compactPeek = peekBlock.replace(/\s+/g, '')
    expect(compactLightRoot).toContain('var(--worktree-sidebar')
    expect(compactLightRoot).toContain('var(--worktree-sidebar-foreground')
    expect(compactLightRoot).toContain('var(--worktree-sidebar-accent')
    expect(compactLightRoot).toContain('var(--worktree-sidebar-border')
    expect(compactDarkRoot).toContain('var(--worktree-sidebar')
    expect(compactDarkRoot).toContain('var(--worktree-sidebar-foreground')
    expect(compactPeek).toContain('var(--floating-surface')
    expect(compactPeek).toContain('var(--floating-border')
    expect(compactPeek).toContain('var(--popover-foreground')

    const offlinePillRule = /\.orca-ms-dev-pill\.is-offline\s*\{([^}]*)\}/.exec(css)?.[1]
    expect(offlinePillRule).not.toContain('opacity')
    expect(offlinePillRule).toContain('--ms-offline')

    const mainLightMatch = /:root\s*\{([^}]*--worktree-sidebar:[^}]*)\}/.exec(mainCss)?.[1]
    const mainDarkMatch = /\.dark\s*\{([^}]*--worktree-sidebar:[^}]*)\}/.exec(mainCss)?.[1]
    if (!mainLightMatch || !mainDarkMatch) {
      throw new Error('Expected :root and .dark theme blocks in main.css')
    }
    const nativeLight = parseCssVars(mainLightMatch)
    const nativeDark = parseCssVars(mainDarkMatch)
    const nativeDarkBlue: Record<string, string> = {
      ...nativeDark,
      '--background': '#222429',
      '--foreground': '#D1D3DA',
      '--card': '#26282D',
      '--ring': '#4781EE',
      '--worktree-sidebar': '#222429',
      '--worktree-sidebar-foreground': '#D1D3DA',
      '--worktree-sidebar-border': '#3A3E46',
      '--worktree-sidebar-ring': '#4781EE',
      '--worktree-sidebar-accent': '#293F65',
      '--worktree-sidebar-accent-foreground': '#D1D3DA'
    }

    for (const [label, nativeTokens, msTokens] of [
      ['light', nativeLight, parseCssVars(lightRootBlock)],
      ['dark', nativeDark, parseCssVars(darkRootBlock)],
      ['dark-blue', nativeDarkBlue, parseCssVars(darkRootBlock)]
    ] as const) {
      const merged = { ...nativeTokens, ...msTokens }
      const surfaces = [
        '--ms-sidebar',
        '--ms-surface-2',
        '--ms-canvas',
        '--ms-selected-bg',
        '--ms-drawer-bg'
      ].map((name) => [name, resolveCssRgb(merged[name]!, merged)] as const)
      const inks = ['--ms-ink', '--ms-ink-2', '--ms-muted', '--ms-faint', '--ms-offline'].map(
        (name) => [name, resolveCssRgb(merged[name]!, merged)] as const
      )
      for (const [inkName, inkRgb] of inks) {
        for (const [surfaceName, surfaceRgb] of surfaces) {
          const ratio = contrastRatioRgb(inkRgb, surfaceRgb)
          expect(ratio, `${label} ${inkName} on ${surfaceName}`).toBeGreaterThanOrEqual(4.5)
        }
      }
      const focusRingRgb = resolveCssRgb(merged['--ms-focus-ring']!, merged)
      for (const [surfaceName, surfaceRgb] of surfaces) {
        expect(
          contrastRatioRgb(focusRingRgb, surfaceRgb),
          `${label} --ms-focus-ring on ${surfaceName}`
        ).toBeGreaterThanOrEqual(3)
      }
      for (const tone of ['yellow', 'green', 'blue', 'red'] as const) {
        const textRgb = resolveCssRgb(merged[`--mo-${tone}-text`]!, merged)
        const bgRgb = resolveCssRgb(merged[`--mo-${tone}-bg`]!, merged)
        expect(
          contrastRatioRgb(textRgb, bgRgb),
          `${label} --mo-${tone}-text on --mo-${tone}-bg`
        ).toBeGreaterThanOrEqual(4.5)
        // B26: Non-text status dots MUST meet WCAG 2.1 SC 1.4.11 >= 3.0:1 against EVERY sidebar surface in Light, Dark, and Dark-Blue.
        const dotRgb = resolveCssRgb(merged[`--mo-${tone}`]!, merged)
        for (const [surfaceName, surfaceRgb] of surfaces) {
          expect(
            contrastRatioRgb(dotRgb, surfaceRgb),
            `${label} --mo-${tone} dot on ${surfaceName}`
          ).toBeGreaterThanOrEqual(3)
        }
      }
    }
  })
})
