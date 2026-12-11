import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import type {
  AiVaultListResult,
  AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectHostSetup } from '../../../../shared/project/project-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'
import {
  buildBotViewGroups,
  resolveMinimalSidebarSubscribedBotKeys
} from './minimal-sidebar-bot-groups'
import { resolveBotProjectBindings } from './minimal-sidebar-bot-project-bindings'
import {
  resolveMinimalSidebarForceSubscribedBotKeys,
  resolveMinimalSidebarSubscriptionBots
} from './minimal-sidebar-bot-subscriptions-plan'
import { buildBotSummaries, buildHostScopedBotPreviewFacts } from './minimal-sidebar-bot-summaries'
import {
  buildDeviceDescriptors,
  buildDevicePills,
  buildMinimalSidebarRepoIndex
} from './minimal-sidebar-devices'
import {
  isLocalRootEntryCurrentForBotChat,
  mapBotChatToMinimalStatus
} from './minimal-sidebar-model'
import { parseMinimalSidebarPrefs } from './minimal-sidebar-prefs-codec'
import {
  readMinimalSidebarPrefs,
  recordMinimalSidebarClosedSessions,
  resetMinimalSidebarPrefsForTest,
  settleMinimalSidebarRow,
  syncMinimalSidebarOpenSettledKeys
} from './minimal-sidebar-prefs'
import { buildProjectCatalog, repoProjectKey } from './minimal-sidebar-project-catalog'
import { buildProjectTreeView } from './minimal-sidebar-project-tree'
import type {
  MinimalSidebarBotSummary,
  MinimalSidebarClosedSession,
  MinimalSidebarFolds,
  MinimalSidebarRow
} from './minimal-sidebar-types'
import {
  chunkAiVaultScopePaths,
  findExternallyDeletedClosedSessionKeys,
  mapAiVaultResultToClosedSessions
} from './minimal-sidebar-vault-history'

const EMPTY_FOLDS: MinimalSidebarFolds = {
  archive: false,
  settledBotChats: false,
  inactiveBots: false,
  openBotKeys: {},
  hasExplicitBotFolds: false,
  collapsedProjectKeys: {}
}

function makeRepo(id: string, name: string, path: string, hostId: ExecutionHostId = 'local'): Repo {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Repo fixture.
  return {
    id,
    displayName: name,
    path,
    executionHostId: hostId === 'local' ? undefined : hostId,
    addedAt: 100
  } as unknown as Repo
}

function makeFolder(
  id: string,
  name: string,
  folderPath: string,
  extra: Partial<FolderWorkspace> = {}
): FolderWorkspace {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal FolderWorkspace fixture.
  return {
    id,
    name,
    folderPath,
    comment: '',
    isUnread: false,
    isPinned: false,
    isArchived: false,
    lastActivityAt: 100,
    createdAt: 100,
    updatedAt: 100,
    ...extra
  } as unknown as FolderWorkspace
}

function makeWorktree(
  id: string,
  repoId: string,
  path: string,
  extra: Partial<Worktree> = {}
): Worktree {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Worktree fixture.
  return {
    id,
    repoId,
    path,
    branch: 'main',
    displayName: 'main',
    comment: '',
    isMainWorktree: true,
    isArchived: false,
    lastActivityAt: 100,
    ...extra
  } as unknown as Worktree
}

function makeBot(id: string, hostId: ExecutionHostId = 'local', extra: Partial<Bot> = {}): Bot {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Bot fixture.
  return {
    id,
    name: `Bot ${id}`,
    hostId,
    folderWorkspaceId: `home-${id}`,
    agent: 'claude',
    createdAt: 100,
    ...extra
  } as unknown as Bot
}

function makeBotSummary(
  bot: Bot,
  extra: Partial<MinimalSidebarBotSummary> = {}
): MinimalSidebarBotSummary {
  return {
    botKey: botRefKey(bot),
    bot,
    name: bot.name,
    hostId: bot.hostId,
    hostLabel: bot.hostId === 'local' ? 'Local' : bot.hostId,
    offline: false,
    paused: Boolean(bot.paused),
    lastActivityAt: 100,
    sidebarIndex: 0,
    listedNeedsOwner: 0,
    fallbackStatus: 'idle',
    homeStatus: 'idle',
    fallbackUnread: false,
    active: false,
    ...extra
  }
}

function makeVaultSession(
  overrides: Partial<AiVaultSession> & { sessionId: string }
): AiVaultSession {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal AiVaultSession fixture.
  return {
    id: `v:${overrides.sessionId}`,
    agent: 'claude',
    title: `Title ${overrides.sessionId}`,
    cwd: '/work/orca',
    filePath: `/vault/${overrides.sessionId}.jsonl`,
    executionHostId: 'local',
    messageCount: 2,
    previewMessages: [{ role: 'user', text: 'hello' }],
    queuedMessageCount: 0,
    subagentTranscriptCount: 0,
    resumeCommand: `claude --resume ${overrides.sessionId}`,
    subagent: null,
    updatedAt: new Date(5_000).toISOString(),
    modifiedAt: new Date(5_000).toISOString(),
    ...overrides
  } as unknown as AiVaultSession
}

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '')
  const channels = [0, 2, 4].map((offset) => {
    const raw = Number.parseInt(clean.slice(offset, offset + 2), 16) / 255
    return raw <= 0.03928 ? raw / 12.92 : ((raw + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!
}

function contrastRatio(hexA: string, hexB: string): number {
  const lA = relativeLuminance(hexA)
  const lB = relativeLuminance(hexB)
  const [hi, lo] = lA >= lB ? [lA, lB] : [lB, lA]
  return (hi + 0.05) / (lo + 0.05)
}

describe('minimal-sidebar T6-A R2 projections, vault, subscriptions, codec & WCAG regressions', () => {
  beforeEach(() => {
    resetMinimalSidebarPrefsForTest()
  })

  it('N2 + B7: preserves remote closedSessions on unscoped host-discovery issue or missing hostInfo, and prunes only >cutoff missing sessions when >=200 capped', () => {
    const remoteStored: MinimalSidebarClosedSession = {
      sessionId: 'remote-keep',
      workspaceId: 'r::w',
      hostId: 'runtime:mac',
      projectKey: 'repo:runtime:mac\u0000r',
      projectName: 'Remote',
      title: 'Remote Chat',
      path: '/remote/p',
      closedAt: 10_000
    }
    const localNewDeleted: MinimalSidebarClosedSession = {
      sessionId: 'local-new-deleted',
      workspaceId: 'l::w',
      hostId: 'local',
      projectKey: 'repo:local\u0000l',
      projectName: 'Local',
      title: 'Recent Deleted',
      path: '/local/p',
      lastActivityAt: 9_000,
      closedAt: 9_000
    }
    const localOldKept: MinimalSidebarClosedSession = {
      sessionId: 'local-old-kept',
      workspaceId: 'l::w',
      hostId: 'local',
      projectKey: 'repo:local\u0000l',
      projectName: 'Local',
      title: 'Old Historical',
      path: '/local/p',
      lastActivityAt: 1_000,
      closedAt: 9_500
    }

    // N2: Unscoped issue without executionHostId (like discoverAiVaultHosts failing) must NOT prune remote closedSessions.
    const unscopedIssueResult: AiVaultListResult = {
      sessions: [makeVaultSession({ sessionId: 'local-alive', executionHostId: 'local' })],
      issues: [
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal AiVaultScanIssue fixture.
        {
          agent: 'claude',
          path: 'runtime environments',
          message: 'Runtime hosts are unavailable.'
        } as unknown as AiVaultListResult['issues'][number]
      ],
      scannedAt: new Date(10_000).toISOString()
    }
    expect(
      findExternallyDeletedClosedSessionKeys({
        storedClosedSessions: { 'session:runtime:mac\u0000remote-keep': remoteStored },
        authoritativeResult: unscopedIssueResult,
        limit: 200
      })
    ).toEqual([])

    // N2: Host absent from returned hostInfos must NOT be pruned even with 0 issues.
    expect(
      findExternallyDeletedClosedSessionKeys({
        storedClosedSessions: { 'session:runtime:mac\u0000remote-keep': remoteStored },
        authoritativeResult: {
          sessions: [],
          issues: [],
          scannedAt: new Date(10_000).toISOString(),
          hostInfos: []
        },
        limit: 200
      })
    ).toEqual([])

    // B7: Capped >= 200 result still prunes a missing session strictly newer than the 200th cutoff (5_000),
    // while keeping an older session (lastActivityAt 1_000 <= 5_000, even if closedAt was later).
    const cappedSessions: AiVaultSession[] = Array.from({ length: 200 }, (_, idx) =>
      makeVaultSession({
        sessionId: `alive-${idx}`,
        executionHostId: 'local',
        updatedAt: new Date(5_000 + idx * 10).toISOString(),
        modifiedAt: new Date(5_000 + idx * 10).toISOString()
      })
    )
    const staleAtCap = findExternallyDeletedClosedSessionKeys({
      storedClosedSessions: {
        'session:local\u0000local-new-deleted': localNewDeleted,
        'session:local\u0000local-old-kept': localOldKept
      },
      authoritativeResult: {
        sessions: cappedSessions,
        issues: [],
        scannedAt: new Date(12_000).toISOString()
      },
      limit: 200
    })
    expect(staleAtCap).toEqual(['session:local\u0000local-new-deleted'])
  })

  it('B6 + N5: chunks >64 scope paths prioritizing active device, matches CLI subdirectory cwds & deduped folder aliases, and blocks Bot workers from leaking into Sessions Settled', () => {
    const paths = Array.from({ length: 65 }, (_, i) => `/work/proj-${i}`)
    const chunks = chunkAiVaultScopePaths(paths, ['/work/proj-64'])
    expect(chunks).toHaveLength(2)
    expect(chunks[0]![0]).toBe('/work/proj-64')
    expect(chunks[0]).toHaveLength(64)
    expect(chunks[1]).toHaveLength(1)

    const repo = makeRepo('repo-orca', 'Orca', '/work/orca', 'local')
    const dedupedFolder = makeFolder('fw-dup', 'Orca Folder', '/work/orca')
    const botWorker = makeWorktree('repo-orca::bot-worker-1', 'repo-orca', '/work/orca-bot-wt', {
      isMainWorktree: false,
      botOwner: { installationId: 'inst-1', botId: 'bot-1', how: 'created' }
    })
    const repoIndex = buildMinimalSidebarRepoIndex([repo])
    const { projects, projectInfoByWorktreeIdentity } = buildProjectCatalog({
      repos: [repo],
      folders: [dedupedFolder],
      projectGroups: [],
      worktrees: [botWorker],
      activeWorktreeIdentities: new Set(),
      repoIndex,
      hostLabels: new Map(),
      localDeviceLabel: 'Local'
    })

    const excludedIdentities = new Set([composeWorktreeHostIdentity('local', botWorker.id)])
    const mapped = mapAiVaultResultToClosedSessions({
      sessions: [
        // B6: CLI started from subdirectory inside project
        makeVaultSession({
          sessionId: 'cli-sub',
          cwd: '/work/orca/packages/web',
          resumeCommand: 'codex resume cli-sub'
        }),
        // B6: Non-matching sibling path with shared prefix must NOT match
        makeVaultSession({
          sessionId: 'cli-sibling',
          cwd: '/work/orca-other/src',
          resumeCommand: 'codex resume cli-sibling'
        }),
        // B6: Structured chat recorded under deduped FolderWorkspace alias
        makeVaultSession({
          sessionId: 'folder-chat-1',
          cwd: '/work/orca',
          structuredSession: {
            sessionId: 'folder-chat-1',
            workspaceId: folderWorkspaceKey(dedupedFolder.id)
          }
        }),
        // N5: Bot worker structured session must NEVER map into Sessions closedSessions
        makeVaultSession({
          sessionId: 'bot-worker-chat',
          cwd: '/work/orca-bot-wt',
          structuredSession: {
            sessionId: 'bot-worker-chat',
            workspaceId: botWorker.id
          }
        }),
        // N5: Bot worker CLI session inside worker path must NEVER leak
        makeVaultSession({
          sessionId: 'bot-worker-cli',
          cwd: '/work/orca-bot-wt/sub',
          resumeCommand: 'codex resume bot-worker-cli'
        })
      ],
      projects,
      worktrees: [botWorker],
      repoIndex,
      projectInfoByWorktreeIdentity,
      excludedWorktreeIdentities: excludedIdentities,
      deletedSessionKeys: new Set()
    })

    expect(mapped.map((s) => s.sessionId)).toEqual(['cli-sub', 'folder-chat-1'])
    expect(mapped[0]?.projectKey).toBe(repoProjectKey('local', 'repo-orca'))
    expect(mapped[1]?.projectKey).toBe(repoProjectKey('local', 'repo-orca'))

    // N5 defense-in-depth in buildProjectTreeView: even if a worker closedSession existed in prefs, Mode A drops it.
    const tree = buildProjectTreeView({
      catalog: projects,
      sessionRows: [],
      botRows: [],
      bots: [],
      boundProjectKeysByBotKey: new Map(),
      closedSessions: [
        {
          sessionId: 'active-worker-sess',
          workspaceId: botWorker.id,
          hostId: 'local',
          projectKey: repoProjectKey('local', 'repo-orca'),
          projectName: 'Orca',
          title: 'Active Worker',
          path: botWorker.path,
          closedAt: 500
        }
      ],
      allOpenSessionKeys: new Set(['local\u0000active-worker-sess']),
      excludedWorktreeIdentities: excludedIdentities,
      hostLabels: new Map(),
      localDeviceLabel: 'Local',
      activeDevice: 'all',
      fuseProjectBots: false,
      query: '',
      now: 1_000
    })
    expect(tree.settledRows).toHaveLength(0)
  })

  it('B8: cold-starting into paired-machine single-device Sessions subscribes local Bot managing a paired project', () => {
    const remoteRepo = makeRepo('repo-mac', 'Mac App', '/mac/app', 'runtime:mac')
    const repoIndex = buildMinimalSidebarRepoIndex([remoteRepo])
    const { projects, projectInfoByWorktreeIdentity } = buildProjectCatalog({
      repos: [remoteRepo],
      folders: [],
      projectGroups: [],
      worktrees: [],
      activeWorktreeIdentities: new Set(),
      repoIndex,
      hostLabels: new Map([['runtime:mac', 'Mac']]),
      localDeviceLabel: 'Local'
    })
    const localBot = makeBot('bot-local', 'local', { projectId: 'proj-cross' })
    const localBotSummary = makeBotSummary(localBot)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal ProjectHostSetup fixture.
    const setup = {
      id: 'setup-1',
      projectId: 'proj-cross',
      hostId: 'runtime:mac',
      repoId: 'repo-mac',
      path: '/mac/app',
      displayName: 'Mac App'
    } as unknown as ProjectHostSetup

    const binding = resolveBotProjectBindings({
      bot: localBotSummary,
      workerWorktrees: [],
      catalog: projects,
      projectInfoByWorktreeIdentity,
      storeProjects: [],
      projectHostSetups: [setup],
      repoIndex
    })
    expect(binding.allBoundProjectKeys).toEqual([repoProjectKey('runtime:mac', 'repo-mac')])

    const boundMap = new Map([[localBotSummary.botKey, binding.allBoundProjectKeys]])
    const subscriptionBots = resolveMinimalSidebarSubscriptionBots({
      allBots: [localBotSummary],
      botsInDeviceScope: [],
      activeDevice: 'runtime:mac',
      view: 'status',
      fuseProjectBots: true,
      catalog: projects,
      boundProjectKeysByBotKey: boundMap
    })
    expect(subscriptionBots.map((b) => b.botKey)).toEqual([localBotSummary.botKey])

    const forcePlan = resolveMinimalSidebarForceSubscribedBotKeys({
      view: 'status',
      fuseProjectBots: true,
      settledBotChatsOpen: false,
      hasSearchQuery: false,
      botsInDeviceScope: [],
      subscriptionBots,
      boundProjectKeysByBotKey: boundMap
    })
    const subscribed = resolveMinimalSidebarSubscribedBotKeys({
      botsInDeviceScope: subscriptionBots,
      inactiveBotKeys: new Set(),
      inactiveDrawerOpen: false,
      folds: EMPTY_FOLDS,
      defaultOpenBotKey: null,
      forceSubscribedBotKeys: forcePlan.keys,
      allowPausedForceSubscribe: forcePlan.allowPaused
    })
    expect(subscribed.has(localBotSummary.botKey)).toBe(true)
  })

  it('B14: stale local failed rootEntry never overrides newer Bot tree replying or newer turnDone.at', () => {
    const staleFailedEntry = {
      state: 'done' as const,
      stateStartedAt: 1_000,
      updatedAt: 3_000,
      mainAgent: { state: 'done' as const, stateStartedAt: 1_000, outcome: 'failure' as const }
    }
    const replyingChat: BotChatTreeChat = {
      chatId: 't-1',
      title: 'Topic',
      origin: 'side',
      live: 'replying',
      lastActiveAt: 2_000,
      unread: false,
      closed: false,
      running: [],
      runningTotal: 0,
      finished: [],
      finishedTotal: 0,
      failedTotal: 0
    }
    expect(isLocalRootEntryCurrentForBotChat(replyingChat, staleFailedEntry)).toBe(false)
    expect(mapBotChatToMinimalStatus(replyingChat, staleFailedEntry, 3_500)).toBe('working')

    const newerDoneChat: BotChatTreeChat = {
      ...replyingChat,
      live: 'idle',
      unread: true,
      turnDone: { paneKey: 'chat:t-1', at: 2_000 }
    }
    expect(isLocalRootEntryCurrentForBotChat(newerDoneChat, staleFailedEntry)).toBe(false)
    expect(mapBotChatToMinimalStatus(newerDoneChat, staleFailedEntry, 3_500)).toBe('done_unread')

    const currentFailedEntry = {
      state: 'done' as const,
      stateStartedAt: 2_500,
      updatedAt: 2_500,
      mainAgent: { state: 'done' as const, stateStartedAt: 2_500, outcome: 'failure' as const }
    }
    expect(isLocalRootEntryCurrentForBotChat(newerDoneChat, currentFailedEntry)).toBe(true)
    expect(mapBotChatToMinimalStatus(newerDoneChat, currentFailedEntry, 3_500)).toBe('failed')
  })

  it('B17: folded Bot failed worker rolls into group.counts.failed and Device pill red status', () => {
    const bot = makeBot('cto', 'runtime:mac')
    const home = makeFolder('home-cto', 'CTO', '/mac/cto', { executionHostId: 'runtime:mac' })
    const worker = makeWorktree('r::w1', 'r', '/mac/r-w1', {
      isMainWorktree: false,
      hostId: 'runtime:mac'
    })
    const repoIndex = buildMinimalSidebarRepoIndex([makeRepo('r', 'Repo', '/mac/r', 'runtime:mac')])
    const statusByIdentity = new Map<string, 'inactive' | 'failed'>([
      [composeWorktreeHostIdentity('runtime:mac', folderWorkspaceKey(home.id)), 'inactive'],
      [composeWorktreeHostIdentity('runtime:mac', worker.id), 'failed']
    ])
    const previewByBotKey = buildHostScopedBotPreviewFacts({
      pairs: [{ bot, home }],
      statusWorkersByHome: [[worker]],
      statusByWorktreeIdentity: statusByIdentity,
      repoIndex
    })
    const [summary] = buildBotSummaries({
      orderedBots: [bot],
      botMetaSnapshot: '0:0:0',
      previewByBotKey,
      activeSelection: {
        activeWorktreeId: null,
        activeWorkspaceExecutionHostId: null,
        selectedTabId: null,
        activeSessionId: null,
        activeSessionWorkspaceId: null,
        activeSessionHostId: null
      },
      hostLabels: new Map([['runtime:mac', 'Mac']]),
      localDeviceLabel: 'Local',
      offlineHostIds: new Set()
    })
    const idleHomeRow: MinimalSidebarRow = {
      id: `bot-home:${summary!.botKey}`,
      kind: 'bot_home',
      isHomeChat: true,
      botKey: summary!.botKey,
      botId: bot.id,
      botName: bot.name,
      hostId: 'runtime:mac',
      hostLabel: 'Mac',
      title: 'Home chat',
      summary: '',
      status: 'idle',
      unread: false,
      lastActivityAt: 100,
      repoName: '',
      branch: '',
      path: '/mac/cto',
      selected: false,
      target: { kind: 'bot_home', bot }
    }
    const botView = buildBotViewGroups([summary!], [idleHomeRow], {
      activeDevice: 'all',
      query: '',
      now: 200
    })
    expect(botView.groups[0]?.dotStatus).toBe('failed')
    expect(botView.groups[0]?.counts.failed).toBe(1)
    expect(botView.groups[0]?.counts.urgent).toBe(1)
    expect(botView.groups[0]?.countTone).toBe('red')

    const { visible } = buildDeviceDescriptors({
      environments: [
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal runtime env fixture.
        { id: 'mac', name: 'Mac' } as unknown as Parameters<
          typeof buildDeviceDescriptors
        >[0]['environments'][number]
      ],
      sshTargetLabels: new Map(),
      bots: [summary!],
      worktrees: [],
      repoIndex,
      hostLabels: new Map([['runtime:mac', 'Mac']]),
      offlineHostIds: new Set(),
      localDeviceLabel: 'Local'
    })
    const pills = buildDevicePills(visible, [], 'All', 'All devices', undefined, botView.groups)
    const macPill = pills.find((p) => p.id === 'runtime:mac')
    expect(macPill?.dotTone).toBe('red')
    expect(macPill?.counts.failed).toBe(1)
    expect(macPill?.urgentCount).toBe(1)
    expect(macPill?.countTone).toBe('red')
  })

  it('B18: global Settled chats drawer includes >20th online Bot and paused Bots, plus renders persisted settled Topic metadata', () => {
    const bots = [
      ...Array.from({ length: 21 }, (_, idx) =>
        makeBotSummary(makeBot(`b-${idx}`, 'local'), { sidebarIndex: idx })
      ),
      makeBotSummary(makeBot('b-paused', 'local', { paused: true }), {
        paused: true,
        sidebarIndex: 21
      })
    ]
    const forcePlan = resolveMinimalSidebarForceSubscribedBotKeys({
      view: 'bots',
      fuseProjectBots: true,
      settledBotChatsOpen: true,
      hasSearchQuery: false,
      botsInDeviceScope: bots,
      subscriptionBots: bots,
      boundProjectKeysByBotKey: new Map()
    })
    const subscribed = resolveMinimalSidebarSubscribedBotKeys({
      botsInDeviceScope: bots,
      inactiveBotKeys: new Set(),
      inactiveDrawerOpen: false,
      folds: EMPTY_FOLDS,
      defaultOpenBotKey: null,
      forceSubscribedBotKeys: forcePlan.keys,
      allowPausedForceSubscribe: forcePlan.allowPaused
    })
    expect(subscribed.has(bots[20]!.botKey)).toBe(true)
    expect(subscribed.has(bots[21]!.botKey)).toBe(true)

    const pausedBot = bots[21]!
    const bot21 = bots[20]!
    const view = buildBotViewGroups(bots, [], {
      activeDevice: 'all',
      query: 'release audit',
      now: 10_000,
      persistedSettledBotChats: {
        [`chat:${bot21.botKey}:t-21`]: {
          chatId: 't-21',
          botKey: bot21.botKey,
          botId: bot21.bot.id,
          botName: bot21.name,
          hostId: 'local',
          title: 'Release audit 21',
          settledAt: 9_000
        },
        [`chat:${pausedBot.botKey}:t-paused`]: {
          chatId: 't-paused',
          botKey: pausedBot.botKey,
          botId: pausedBot.bot.id,
          botName: pausedBot.name,
          hostId: 'local',
          title: 'Release audit paused',
          settledAt: 8_000
        }
      }
    })
    expect(view.settledTopicChats.map((r) => r.title)).toEqual([
      'Release audit 21',
      'Release audit paused'
    ])
  })

  it('B27: cold reload round-trip preserves still-open settled tab exempt from 200-entry historical LRU cap', () => {
    const openTabKey = 'tab:local\u0000wt-1\u0000t-open\u0000t-open:main'
    const openSet = new Set([openTabKey])
    settleMinimalSidebarRow(openTabKey, 10, openSet)
    for (let i = 0; i < 200; i += 1) {
      settleMinimalSidebarRow(`chat:local:bot:hist-${i}`, 1_000 + i, openSet)
    }

    const beforeReload = readMinimalSidebarPrefs()
    expect(Object.keys(beforeReload.settledRows)).toHaveLength(201)
    expect(beforeReload.settledRows[openTabKey]).toBe(10)
    expect(beforeReload.openSettledKeys).toContain(openTabKey)

    // Cold reload via real codec JSON round-trip must preserve the open settled tab!
    const reloaded = parseMinimalSidebarPrefs(JSON.stringify(beforeReload))
    expect(Object.keys(reloaded.settledRows)).toHaveLength(201)
    expect(reloaded.settledRows[openTabKey]).toBe(10)
    expect(reloaded.openSettledKeys).toContain(openTabKey)

    // Closing the tab migrates it out of openSettledKeys so it no longer bypasses the 200-entry cap.
    syncMinimalSidebarOpenSettledKeys(new Set())
    expect(readMinimalSidebarPrefs().openSettledKeys).toEqual([])
    expect(readMinimalSidebarPrefs().settledRows[openTabKey]).toBeUndefined()

    // Closing a session via recordMinimalSidebarClosedSessions also removes its openSettledKeys entry.
    const sessionKey = 'session:local\u0000s-open'
    settleMinimalSidebarRow(sessionKey, 50, new Set([sessionKey]))
    expect(readMinimalSidebarPrefs().openSettledKeys).toContain(sessionKey)
    recordMinimalSidebarClosedSessions([
      [
        sessionKey,
        {
          sessionId: 's-open',
          workspaceId: 'w',
          hostId: 'local',
          projectKey: 'p',
          projectName: 'P',
          title: 'S',
          path: '/p',
          closedAt: 100
        }
      ]
    ])
    expect(readMinimalSidebarPrefs().openSettledKeys).not.toContain(sessionKey)
  })

  it('B26: light-mode hidden-devices search focus border and --ms-focus-ring achieve >= 5.5:1 WCAG contrast on white and sidebar backgrounds', () => {
    const css = readFileSync(resolve(__dirname, 'minimal-sidebar.css'), 'utf8')
    const searchFocusMatch = css.match(
      /\.orca-ms-hidden-dev-search:focus-within\s*\{[^}]*border-color:\s*(#[0-9a-fA-F]{6})\s*;/
    )
    expect(searchFocusMatch).not.toBeNull()
    const borderHex = searchFocusMatch![1]!
    expect(contrastRatio(borderHex, '#ffffff')).toBeGreaterThanOrEqual(5.5)
    expect(contrastRatio(borderHex, '#f5f5f5')).toBeGreaterThanOrEqual(5.5)

    const rootRingMatch = css.match(
      /\.orca-ms-root\s*\{[\s\S]*?--ms-focus-ring:\s*(#[0-9a-fA-F]{6})\s*;/
    )
    expect(rootRingMatch).not.toBeNull()
    const ringHex = rootRingMatch![1]!
    expect(contrastRatio(ringHex, '#ffffff')).toBeGreaterThanOrEqual(5.5)
    expect(contrastRatio(ringHex, '#f5f5f5')).toBeGreaterThanOrEqual(5.5)
  })
})
