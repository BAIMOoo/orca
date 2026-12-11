import { beforeEach, describe, expect, it } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import type {
  AiVaultListResult,
  AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { AgentStatusEntry } from '../../../../shared/agent-status/contracts/agent-status-types'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { getFolderWorkspaceHostId } from '../../../../shared/folder-workspaces/folder-workspace-host-id'
import { getFolderWorkspaceWorktree } from '../../../../shared/folder-workspaces/folder-workspace-worktree'
import type { ProjectGroup } from '../../../../shared/project/groups/project-group-types'
import type { Project } from '../../../../shared/project/project-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'
import {
  applyRowSettlementState,
  buildBotViewGroups,
  collectResurfacedSettlementKeys,
  isMinimalRowHeldUnsettled,
  isMinimalRowSettled,
  summarizeStatusCounts
} from './minimal-sidebar-model'
import {
  resolveMinimalSidebarExpandedBotKeys,
  resolveMinimalSidebarSubscribedBotKeys
} from './minimal-sidebar-bot-groups'
import { buildHostScopedBotPreviewFacts, buildBotSummaries } from './minimal-sidebar-bot-summaries'
import { sumBotGroupStatusCounts } from './minimal-sidebar-bot-subscriptions-plan'
import { buildDeviceDescriptors, buildMinimalSidebarRepoIndex } from './minimal-sidebar-devices'
import { resetMinimalSidebarPrefsForTest } from './minimal-sidebar-prefs'
import {
  buildProjectCatalog,
  buildProjectTreeView,
  repoProjectKey,
  resolveBotProjectBindings
} from './minimal-sidebar-project-tree'
import {
  assembleBotConversationRows,
  assembleWorkspaceSessionRows,
  type MinimalSidebarActiveSelection,
  type MinimalSidebarWorkspaceTabSnapshot
} from './minimal-sidebar-rows'
import {
  buildVaultProjectLookup,
  findExternallyDeletedClosedSessionKeys,
  mapAiVaultResultToClosedSessions
} from './minimal-sidebar-vault-history'
import type { MinimalSidebarBotSummary, MinimalSidebarRow } from './minimal-sidebar-types'

const EMPTY_ACTIVE: MinimalSidebarActiveSelection = {
  activeWorktreeId: null,
  activeWorkspaceExecutionHostId: null,
  selectedTabId: null,
  activeSessionId: null,
  activeSessionWorkspaceId: null,
  activeSessionHostId: null
}

const LABELS = {
  localDevice: 'Local',
  homeChat: 'Home chat',
  untitledChat: 'New chat',
  botHomeSummary: 'Bot home'
}

function makeRepo(
  id: string,
  displayName: string,
  path: string,
  hostId: ExecutionHostId,
  extra?: Partial<Repo>
): Repo {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Repo fixture for unit tests.
  return {
    id,
    displayName,
    path,
    executionHostId: hostId,
    addedAt: 100,
    ...extra
  } as unknown as Repo
}

function makeWorktree(
  id: string,
  repoId: string,
  path: string,
  extra?: Partial<Worktree>
): Worktree {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Worktree fixture for unit tests.
  return {
    id,
    repoId,
    path,
    branch: 'main',
    displayName: id,
    comment: '',
    isMainWorktree: true,
    isArchived: false,
    isUnread: false,
    lastActivityAt: 1_000,
    hostId: 'local',
    ...extra
  } as unknown as Worktree
}

function makeFolder(
  id: string,
  name: string,
  folderPath: string,
  extra?: Partial<FolderWorkspace>
): FolderWorkspace {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal FolderWorkspace fixture.
  return {
    id,
    name,
    folderPath,
    projectGroupId: 'grp-1',
    comment: '',
    isArchived: false,
    isUnread: false,
    lastActivityAt: 1_000,
    createdAt: 500,
    ...extra
  } as unknown as FolderWorkspace
}

function makeBot(id: string, name: string, hostId: ExecutionHostId, extra?: Partial<Bot>): Bot {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Bot fixture.
  return {
    id,
    name,
    hostId,
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'claude',
    paused: false,
    createdAt: 100,
    ...extra
  } as unknown as Bot
}

function makeBotSummary(
  bot: Bot,
  extra?: Partial<MinimalSidebarBotSummary>
): MinimalSidebarBotSummary {
  return {
    botKey: botRefKey(bot),
    bot,
    name: bot.name,
    hostId: bot.hostId,
    hostLabel: bot.hostId === 'local' ? 'Local' : bot.hostId,
    offline: false,
    paused: Boolean(bot.paused),
    lastActivityAt: 1_000,
    sidebarIndex: 0,
    listedNeedsOwner: 0,
    fallbackStatus: 'idle',
    homeStatus: 'idle',
    fallbackUnread: false,
    active: false,
    ...extra
  }
}

function makeTabSnapshot(
  overrides: Partial<MinimalSidebarWorkspaceTabSnapshot> &
    Pick<MinimalSidebarWorkspaceTabSnapshot, 'tabId' | 'worktreeId' | 'paneKey'>
): MinimalSidebarWorkspaceTabSnapshot {
  return {
    hostId: 'local',
    sessionId: null,
    isStructuredChat: true,
    title: 'Session',
    summary: '',
    isPinned: false,
    status: 'idle',
    unread: false,
    lastActivityAt: 1_000,
    ...overrides
  }
}

function makeChat(chatId: string, overrides?: Partial<BotChatTreeChat>): BotChatTreeChat {
  return {
    chatId,
    title: chatId,
    origin: 'side',
    live: 'idle',
    lastActiveAt: 1_000,
    unread: false,
    closed: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...overrides
  }
}

describe('minimal-sidebar T6-A R1 regression suite — projections, fusion, 5-state & LRU (B6–B18, B20, B27)', () => {
  beforeEach(() => {
    resetMinimalSidebarPrefsForTest()
  })

  it('B6/B7: includes child branch paths & remote hosts in vault lookup, separates local/paired twins, and detects externally deleted sessions', () => {
    const localRepo = makeRepo('repo-1', 'Local Orca', '/local/orca', 'local')
    const remoteRepo = makeRepo('repo-1', 'Remote Orca', '/remote/orca', 'runtime:hub-1')
    const localBranchWt = makeWorktree('repo-1::feat-x', 'repo-1', '/local/orca-feat-x', {
      branch: 'feat/x',
      isMainWorktree: false,
      hostId: 'local'
    })
    const remoteMainWt = makeWorktree('repo-1::/remote/orca', 'repo-1', '/remote/orca', {
      isMainWorktree: true,
      hostId: 'runtime:hub-1'
    })
    const repoIndex = buildMinimalSidebarRepoIndex([localRepo, remoteRepo])
    const { projects } = buildProjectCatalog({
      repos: [localRepo, remoteRepo],
      folders: [],
      projectGroups: [],
      worktrees: [localBranchWt, remoteMainWt],
      activeWorktreeIdentities: new Set(),
      repoIndex,
      hostLabels: new Map([['runtime:hub-1', 'Hub 1']]),
      localDeviceLabel: 'Local'
    })

    // Scope paths include child branch directory as well as primary dirs.
    const lookup = buildVaultProjectLookup({
      projects,
      worktrees: [localBranchWt, remoteMainWt],
      repoIndex
    })
    expect(lookup.scopePaths).toContain('/local/orca-feat-x')
    expect(lookup.scopePaths).toContain('/remote/orca')

    // Local and remote twins with identical workspaceId map strictly to their own host project.
    const sessions: AiVaultSession[] = [
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal remote AiVaultSession fixture.
      {
        id: 'v-remote',
        executionHostId: 'runtime:hub-1',
        agent: 'claude',
        sessionId: 'sess-r1',
        title: 'Remote chat',
        cwd: '/remote/orca',
        branch: 'main',
        filePath: '/remote/f.jsonl',
        updatedAt: '2026-12-10T00:00:00Z',
        modifiedAt: '2026-12-10T00:00:00Z',
        messageCount: 2,
        previewMessages: [],
        resumeCommand: '',
        structuredSession: { sessionId: 'sess-r1', workspaceId: 'repo-1::/remote/orca' }
      } as unknown as AiVaultSession,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal CLI branch AiVaultSession fixture.
      {
        id: 'v-cli-branch',
        executionHostId: 'local',
        agent: 'codex',
        sessionId: 'cli-branch-1',
        title: 'CLI on feat/x',
        cwd: '/local/orca-feat-x',
        branch: 'feat/x',
        filePath: '/local/cli.jsonl',
        updatedAt: '2026-12-10T01:00:00Z',
        modifiedAt: '2026-12-10T01:00:00Z',
        messageCount: 3,
        previewMessages: [],
        resumeCommand: 'codex resume cli-branch-1'
      } as unknown as AiVaultSession
    ]
    const mapped = mapAiVaultResultToClosedSessions({
      sessions,
      projects,
      worktrees: [localBranchWt, remoteMainWt],
      repoIndex,
      deletedSessionKeys: new Set()
    })
    expect(mapped).toHaveLength(2)
    expect(mapped[0]).toMatchObject({
      sessionId: 'sess-r1',
      hostId: 'runtime:hub-1',
      projectName: 'Remote Orca'
    })
    expect(mapped[1]).toMatchObject({
      sessionId: 'cli-branch-1',
      hostId: 'local',
      projectName: 'Local Orca',
      branchBadge: 'feat/x',
      isStructuredChat: false,
      resumeCommand: 'codex resume cli-branch-1'
    })

    // B7: authoritative vault scan without a persisted stored session marks it for pruning (while respecting failed hosts).
    const authoritative: AiVaultListResult = {
      sessions: [sessions[0]!],
      issues: [
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal AiVaultScanIssue fixture.
        {
          agent: 'claude',
          kind: 'host',
          executionHostId: 'runtime:offline',
          path: '',
          message: 'offline'
        } as unknown as AiVaultListResult['issues'][number]
      ],
      scannedAt: '2026-12-11T00:00:00Z'
    }
    const stale = findExternallyDeletedClosedSessionKeys({
      storedClosedSessions: {
        'session:local\u0000deleted-elsewhere': {
          sessionId: 'deleted-elsewhere',
          workspaceId: 'repo-1::/local/orca',
          hostId: 'local',
          projectKey: repoProjectKey('local', 'repo-1'),
          projectName: 'Local Orca',
          title: 'Deleted',
          path: '/local/orca',
          closedAt: 100
        },
        'session:runtime:offline\u0000keep-me': {
          sessionId: 'keep-me',
          workspaceId: 'w',
          hostId: 'runtime:offline',
          projectKey: 'p',
          projectName: 'Offline',
          title: 'Offline',
          path: '/off',
          closedAt: 100
        }
      },
      authoritativeResult: authoritative,
      limit: 200
    })
    expect(stale).toEqual(['session:local\u0000deleted-elsewhere'])
  })

  it('B8/B9/B10/B17/B18: routes multi-project Bot topics via workspaceChats without broadcast, supports Project.members & folder handoffs, excludes Bot workers in Mode A, blocks stale unseen Topics, counts fused rows, and keeps settled fused Topics in Sessions drawer', () => {
    const repoA = makeRepo('repo-a', 'Alpha', '/work/alpha', 'local')
    const repoB = makeRepo('repo-b', 'Beta', '/work/beta', 'local')
    const remoteFolder = makeFolder('dm-1', 'dm', '/srv/dm', { executionHostId: 'runtime:sih' })
    const workerA = makeWorktree('repo-a::bot-wt-a', 'repo-a', '/work/alpha-bot', {
      isMainWorktree: false,
      botOwner: { installationId: 'inst-1', botId: 'cto', how: 'created' }
    })
    const workerB = makeWorktree('repo-b::bot-wt-b', 'repo-b', '/work/beta-bot', {
      isMainWorktree: false,
      botOwner: { installationId: 'inst-1', botId: 'cto', how: 'created' }
    })
    const repoIndex = buildMinimalSidebarRepoIndex([repoA, repoB])
    const { projects, projectInfoByWorktreeIdentity } = buildProjectCatalog({
      repos: [repoA, repoB],
      folders: [remoteFolder],
      projectGroups: [],
      worktrees: [workerA, workerB],
      activeWorktreeIdentities: new Set(),
      repoIndex,
      hostLabels: new Map([['runtime:sih', 'SIH']]),
      localDeviceLabel: 'Local'
    })

    // B9: Bot-owned Git worker worktrees produce ZERO manual session rows even when they have open tabs!
    const tabsByIdentity = new Map<string, readonly MinimalSidebarWorkspaceTabSnapshot[]>([
      [
        composeWorktreeHostIdentity('local', workerA.id),
        [
          makeTabSnapshot({
            tabId: 't-bot-w',
            worktreeId: workerA.id,
            paneKey: 'chat:w-a',
            sessionId: 'w-a',
            status: 'working'
          })
        ]
      ]
    ])
    const manualSessions = assembleWorkspaceSessionRows({
      worktrees: [workerA, workerB],
      workspaceTabsByIdentity: tabsByIdentity,
      projectInfoByWorktreeIdentity,
      repoIndex,
      hostLabels: new Map(),
      active: EMPTY_ACTIVE,
      localDeviceLabel: 'Local'
    })
    expect(manualSessions).toHaveLength(0)

    // B8: Multi-project Bot using workspaceChats binds Topic A -> Alpha ONLY and Topic B -> Beta ONLY.
    const ctoBot = makeBot('cto', 'CTO', 'local', {
      handedPairedWorkspaces: [{ environmentId: 'sih', worktreeId: 'folder:dm-1' }]
    })
    const ctoSummary = makeBotSummary(ctoBot)
    // Also verify Project.members repo matching.
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Project with members.
    const storeProject = {
      id: 'proj-member',
      sourceRepoIds: [],
      members: [{ repoId: 'repo-b' }]
    } as unknown as Project
    const memberBot = makeBot('mem', 'Member Bot', 'local', { projectId: 'proj-member' })
    const memberBinding = resolveBotProjectBindings({
      bot: makeBotSummary(memberBot),
      workerWorktrees: [],
      catalog: projects,
      projectInfoByWorktreeIdentity,
      storeProjects: [storeProject],
      projectHostSetups: [],
      repoIndex
    })
    expect(memberBinding.botLevelProjectKeys).toContain(repoProjectKey('local', 'repo-b'))

    const ctoBinding = resolveBotProjectBindings({
      bot: ctoSummary,
      workerWorktrees: [workerA, workerB],
      workspaceChats: {
        [workerA.id]: 'topic-a',
        [workerB.id]: 'topic-b'
      },
      catalog: projects,
      projectInfoByWorktreeIdentity,
      storeProjects: [],
      projectHostSetups: [],
      repoIndex
    })
    // Folder handoff matched on remoteFolder without requiring project.repo!
    expect(ctoBinding.botLevelProjectKeys).toContain('folder:runtime:sih\u0000dm-1')
    expect(ctoBinding.chatProjectKeysByChatId.get('topic-a')).toEqual([
      repoProjectKey('local', 'repo-a')
    ])
    expect(ctoBinding.chatProjectKeysByChatId.get('topic-b')).toEqual([
      repoProjectKey('local', 'repo-b')
    ])

    // Assemble Topic A (working), Topic B (settled), and an 11-day-old unseen-only idle Topic C (B10).
    const now = 20 * 24 * 60 * 60 * 1000
    const topicA = makeChat('topic-a', {
      live: 'replying',
      title: 'Alpha work',
      lastActiveAt: now - 100
    })
    const topicB = makeChat('topic-b', {
      unread: false,
      title: 'Beta settled',
      lastActiveAt: now - 200
    })
    const staleUnseen = makeChat('topic-old', {
      live: 'idle',
      unread: false,
      unseen: true,
      closed: false,
      title: '11 day unseen',
      lastActiveAt: now - 11 * 24 * 60 * 60 * 1000
    })
    const botRows = assembleBotConversationRows({
      bots: [ctoSummary],
      homeByBotKey: new Map(),
      itemsByBotKey: new Map(),
      liveItemBotKeys: new Set(),
      botSeenCursorByBotKey: new Map(),
      botItemActivityMarks: {},
      chatsByBotKey: new Map([[ctoSummary.botKey, [topicA, topicB, staleUnseen]]]),
      liveChatBotKeys: new Set([ctoSummary.botKey]),
      active: EMPTY_ACTIVE,
      labels: LABELS,
      now
    })

    // B10: stale unseen-only Topic maps to idle, NOT done_unread!
    expect(botRows.find((r) => r.id.endsWith(':topic-old'))?.status).toBe('idle')

    const settledTopicKey = `chat:${ctoSummary.botKey}:topic-b`
    const tree = buildProjectTreeView({
      catalog: projects,
      sessionRows: [],
      botRows,
      bots: [ctoSummary],
      boundProjectKeysByBotKey: new Map([[ctoSummary.botKey, ctoBinding.allBoundProjectKeys]]),
      botProjectBindingsByBotKey: new Map([[ctoSummary.botKey, ctoBinding]]),
      closedSessions: [],
      hostLabels: new Map([['runtime:sih', 'SIH']]),
      localDeviceLabel: 'Local',
      activeDevice: 'all',
      fuseProjectBots: true,
      query: '',
      now,
      settlement: { settledRows: { [settledTopicKey]: now } }
    })

    const alphaProj = tree.projects.find((p) => p.projectKey === repoProjectKey('local', 'repo-a'))!
    const betaProj = tree.projects.find((p) => p.projectKey === repoProjectKey('local', 'repo-b'))!
    // B8: Topic A appears ONLY under Alpha, NEVER broadcast to Beta!
    expect(alphaProj.sessions.map((r) => r.title)).toEqual(['Alpha work'])
    expect(betaProj.sessions).toHaveLength(0)
    // B10: stale 11-day unseen Topic is NOT poured into any project!
    expect(tree.projects.flatMap((p) => p.sessions).some((r) => r.title === '11 day unseen')).toBe(
      false
    )
    // B17: active fused Bot row IS included in allScopedActiveRows!
    expect(tree.allScopedActiveRows.some((r) => r.title === 'Alpha work')).toBe(true)
    // B18: settled fused Topic B appears in Sessions' settledRows drawer!
    expect(tree.settledRows.some((r) => r.title === 'Beta settled')).toBe(true)
  })

  it('B11/B12: aligns paired-HUB SSH sessions to runtime host and preserves deduped/legacy FolderWorkspace chats', () => {
    const hubRepo = makeRepo('repo-hub', 'Hub SSH App', '/srv/app', 'runtime:hub-1', {
      connectionId: 'runtime-owned-ssh-1'
    })
    const hubWt = makeWorktree('repo-hub::/srv/app', 'repo-hub', '/srv/app', {
      hostId: 'ssh:runtime-owned-ssh-1',
      runtimeOwnerEnvironmentId: 'hub-1',
      isMainWorktree: true
    })
    const localRepo = makeRepo('repo-dup', 'Shared Path', '/work/shared', 'local')
    const dupFolder = makeFolder('fw-dup', 'Shared Folder', '/work/shared', {
      executionHostId: 'local'
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal ProjectGroup fixture.
    const legacyGroup = {
      id: 'grp-remote',
      name: 'Remote Group',
      executionHostId: 'runtime:mac-1'
    } as unknown as ProjectGroup
    const legacyFolder = makeFolder('fw-legacy', 'Legacy Remote', '/mac/dir', {
      projectGroupId: 'grp-remote',
      executionHostId: undefined
    })
    const dupFolderWt = getFolderWorkspaceWorktree(dupFolder, {
      hostId: getFolderWorkspaceHostId(dupFolder, [legacyGroup]),
      connectionId: null
    })
    const legacyFolderWt = getFolderWorkspaceWorktree(legacyFolder, {
      hostId: getFolderWorkspaceHostId(legacyFolder, [legacyGroup]),
      connectionId: null
    })

    const repoIndex = buildMinimalSidebarRepoIndex([hubRepo, localRepo])
    const allWorktrees = [hubWt, dupFolderWt, legacyFolderWt]
    const { projects, projectInfoByWorktreeIdentity } = buildProjectCatalog({
      repos: [hubRepo, localRepo],
      folders: [dupFolder, legacyFolder],
      projectGroups: [legacyGroup],
      worktrees: allWorktrees,
      activeWorktreeIdentities: new Set(),
      repoIndex,
      hostLabels: new Map([
        ['runtime:hub-1', 'Hub 1'],
        ['runtime:mac-1', 'Mac 1']
      ]),
      localDeviceLabel: 'Local'
    })

    const tabs = new Map<string, readonly MinimalSidebarWorkspaceTabSnapshot[]>([
      [
        composeWorktreeHostIdentity('ssh:runtime-owned-ssh-1', hubWt.id),
        [
          makeTabSnapshot({
            tabId: 't-hub',
            worktreeId: hubWt.id,
            hostId: 'ssh:runtime-owned-ssh-1',
            paneKey: 'chat:h1',
            sessionId: 'h1',
            title: 'Hub Session'
          })
        ]
      ],
      [
        composeWorktreeHostIdentity('local', dupFolderWt.id),
        [
          makeTabSnapshot({
            tabId: 't-dup',
            worktreeId: dupFolderWt.id,
            hostId: 'local',
            paneKey: 'chat:d1',
            sessionId: 'd1',
            title: 'Deduped Folder Chat'
          })
        ]
      ],
      [
        composeWorktreeHostIdentity('runtime:mac-1', legacyFolderWt.id),
        [
          makeTabSnapshot({
            tabId: 't-leg',
            worktreeId: legacyFolderWt.id,
            hostId: 'runtime:mac-1',
            paneKey: 'chat:l1',
            sessionId: 'l1',
            title: 'Legacy Remote Chat'
          })
        ]
      ]
    ])

    const rows = assembleWorkspaceSessionRows({
      worktrees: allWorktrees,
      workspaceTabsByIdentity: tabs,
      projectInfoByWorktreeIdentity,
      repoIndex,
      hostLabels: new Map([
        ['runtime:hub-1', 'Hub 1'],
        ['runtime:mac-1', 'Mac 1']
      ]),
      active: EMPTY_ACTIVE,
      localDeviceLabel: 'Local'
    })

    // B11: Hub SSH session inherits runtime:hub-1 scope host so single-device filter finds it!
    const hubTree = buildProjectTreeView({
      catalog: projects,
      sessionRows: rows,
      botRows: [],
      bots: [],
      boundProjectKeysByBotKey: new Map(),
      closedSessions: [],
      hostLabels: new Map([['runtime:hub-1', 'Hub 1']]),
      localDeviceLabel: 'Local',
      activeDevice: 'runtime:hub-1',
      fuseProjectBots: false,
      query: '',
      now: 1_000
    })
    expect(hubTree.projects[0]?.sessions.map((r) => r.title)).toEqual(['Hub Session'])

    // B12: Both deduped same-path folder chat AND legacy group-host remote folder chat survive!
    expect(
      rows.some(
        (r) =>
          r.title === 'Deduped Folder Chat' && r.projectKey === repoProjectKey('local', 'repo-dup')
      )
    ).toBe(true)
    expect(rows.some((r) => r.title === 'Legacy Remote Chat' && r.hostId === 'runtime:mac-1')).toBe(
      true
    )

    // B11: Internal owned SSH target does not leak into visible device bar.
    const { visible } = buildDeviceDescriptors({
      environments: [],
      sshTargetLabels: new Map(),
      repos: [hubRepo],
      folders: [],
      bots: [],
      worktrees: [hubWt],
      repoIndex,
      hostLabels: new Map(),
      offlineHostIds: new Set(),
      localDeviceLabel: 'Local'
    })
    expect(visible.some((d) => d.id === 'ssh:runtime-owned-ssh-1')).toBe(false)
  })

  it('B13/B14/B16/B17/B18/B20: clears stale hold on newer manual Stop, preserves local rootEntry failure, isolates unloaded Topic items from Home, preserves worker failed status, allows settling failed turns, and decouples forced subscription from visual expansion', () => {
    // B13: Previous turn held unsettled at t=1000, newer turn manually stopped at t=2000 -> MUST be idle, NOT green!
    const stoppedRow: MinimalSidebarRow = {
      id: 'session:local\u0000s1',
      settlementKey: 'session:local\u0000s1',
      kind: 'session',
      botKey: null,
      botName: null,
      hostId: 'local',
      hostLabel: 'Local',
      title: 'Stopped turn',
      summary: '',
      status: 'idle',
      endedWithoutCompletion: true,
      unread: false,
      lastActivityAt: 2_000,
      repoName: 'orca',
      branch: 'main',
      path: '/work',
      selected: false,
      target: {
        kind: 'session',
        worktreeId: 'w1',
        hostId: 'local',
        tabId: 't1',
        paneKey: 'chat:s1',
        sessionId: 's1',
        isStructuredChat: true
      }
    }
    const settlement = { unsettledRows: { 'session:local\u0000s1': 1_000 }, settledRows: {} }
    expect(isMinimalRowHeldUnsettled(stoppedRow, settlement)).toBe(false)
    expect(applyRowSettlementState(stoppedRow, settlement).status).toBe('idle')

    // B20: Terminated failed session can be settled, excluded from counts, and resurfaces only on newer failure.
    const failedRow: MinimalSidebarRow = {
      ...stoppedRow,
      endedWithoutCompletion: false,
      status: 'failed',
      lastActivityAt: 2_000
    }
    expect(isMinimalRowSettled(failedRow, { 'session:local\u0000s1': 2_500 })).toBe(true)
    expect(
      applyRowSettlementState(failedRow, { settledRows: { 'session:local\u0000s1': 2_500 } })
        .settledState
    ).toBe('settled')
    expect(
      summarizeStatusCounts([failedRow], { settledRows: { 'session:local\u0000s1': 2_500 } }).failed
    ).toBe(0)
    expect(
      collectResurfacedSettlementKeys([{ ...failedRow, lastActivityAt: 3_000 }], {
        'session:local\u0000s1': 2_500
      })
    ).toHaveLength(1)

    // B14 + B16 + B17: Local authoritative rootEntry overrides chat tree; unloaded Topic T item stays Bot-level; worker failed preserved!
    const bot = makeBot('cto', 'CTO', 'local', { chatSessionId: 'home-sess' })
    const home = makeFolder('fw-cto', 'CTO', '/bots/cto')
    const workerWt = makeWorktree('repo-1::w-fail', 'repo-1', '/work/w-fail', {
      isMainWorktree: false
    })
    const repoIndex = buildMinimalSidebarRepoIndex([])
    const previews = buildHostScopedBotPreviewFacts({
      pairs: [{ bot, home }],
      statusWorkersByHome: [[workerWt]],
      statusByWorktreeIdentity: new Map([
        [composeWorktreeHostIdentity('local', 'folder:fw-cto'), 'inactive'],
        [composeWorktreeHostIdentity('local', workerWt.id), 'failed']
      ]),
      repoIndex
    })
    expect(previews.get(botRefKey(bot))?.rollupMinimalStatus).toBe('failed')

    // Cold-folded Home ignores sibling Topic yellow when home has sibling tabs and home's own pane is idle (B14).
    const [coldSummary] = buildBotSummaries({
      orderedBots: [bot],
      botMetaSnapshot: '0:0:0',
      previewByBotKey: new Map([
        [
          botRefKey(bot),
          {
            status: 'permission',
            unread: false,
            paused: false,
            ownStatus: 'permission',
            rollupMinimalStatus: 'needs_you'
          }
        ]
      ]),
      activeSelection: EMPTY_ACTIVE,
      hostLabels: new Map(),
      localDeviceLabel: 'Local',
      offlineHostIds: new Set(),
      homeByBotKey: new Map([[botRefKey(bot), home]]),
      siblingChatHomeKeys: new Set([botRefKey(bot)])
    })
    expect(coldSummary?.fallbackStatus).toBe('needs_you')
    expect(coldSummary?.homeStatus).toBe('idle')
    expect(coldSummary?.homePath).toBe('/bots/cto')

    // Local rootEntry failure applied on live chat tree + unloaded Topic T item stays out of Home Chat!
    const unassignedOut = new Map()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal AgentStatusEntry fixture.
    const rootFailEntry = {
      state: 'done',
      updatedAt: 1_000,
      mainAgent: { state: 'done', stateStartedAt: 900, outcome: 'failure' }
    } as unknown as AgentStatusEntry
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal BotItem for unloaded Topic T.
    const unloadedTopicItem = {
      uid: 'item-unloaded-t',
      number: 77,
      title: 'Unloaded Topic Ask',
      status: 'needs_you',
      chat: { id: 'topic-unloaded', kind: 'side', title: 'Topic T' },
      owner: { botId: bot.id, name: bot.name },
      question: { text: 'Approve deploy?' },
      wait: null,
      links: [],
      othersLastEventId: 'e12',
      snoozedUntil: null,
      lastActivityAt: 1_500
    } as unknown as BotItem
    const rows = assembleBotConversationRows({
      bots: [makeBotSummary(bot)],
      homeByBotKey: new Map([[botRefKey(bot), home]]),
      itemsByBotKey: new Map([[botRefKey(bot), { items: [unloadedTopicItem] }]]),
      liveItemBotKeys: new Set([botRefKey(bot)]),
      botSeenCursorByBotKey: new Map(),
      botItemActivityMarks: {},
      chatsByBotKey: new Map([[botRefKey(bot), [makeChat('home-sess', { origin: 'home' })]]]),
      liveChatBotKeys: new Set([botRefKey(bot)]),
      agentEntryByPaneKey: new Map([[chatPaneKey('home-sess'), rootFailEntry]]),
      unassignedItemsOut: unassignedOut,
      active: EMPTY_ACTIVE,
      labels: LABELS,
      now: 2_000
    })
    expect(rows[0]?.status).toBe('failed')
    expect(rows[0]?.attributedItems).toBeUndefined()
    expect(unassignedOut.get(botRefKey(bot))?.map((i: { uid: string }) => i.uid)).toEqual([
      'item-unloaded-t'
    ])

    const botGroups = buildBotViewGroups([makeBotSummary(bot)], rows, {
      activeDevice: 'all',
      query: '',
      now: 2_000,
      unassignedItemsByBotKey: unassignedOut
    })
    expect(botGroups.groups[0]?.dotStatus).toBe('needs_you')
    expect(botGroups.groups[0]?.unassignedItems?.map((i) => i.uid)).toEqual(['item-unloaded-t'])
    expect(sumBotGroupStatusCounts(botGroups.groups).needsYou).toBe(1)

    // B18: forceSubscribedBotKeys subscribes folded Bot without visually expanding it in expandedBotKeys.
    const secondBot = makeBotSummary(makeBot('b2', 'Bot 2', 'local'), { sidebarIndex: 1 })
    const userOpen = resolveMinimalSidebarSubscribedBotKeys({
      botsInDeviceScope: [makeBotSummary(bot), secondBot],
      inactiveBotKeys: new Set(),
      inactiveDrawerOpen: false,
      folds: {
        archive: false,
        settledBotChats: true,
        inactiveBots: false,
        openBotKeys: { [botRefKey(bot)]: true },
        hasExplicitBotFolds: true,
        collapsedProjectKeys: {}
      },
      defaultOpenBotKey: botRefKey(bot)
    })
    const forced = resolveMinimalSidebarSubscribedBotKeys({
      botsInDeviceScope: [makeBotSummary(bot), secondBot],
      inactiveBotKeys: new Set(),
      inactiveDrawerOpen: false,
      folds: {
        archive: false,
        settledBotChats: true,
        inactiveBots: false,
        openBotKeys: { [botRefKey(bot)]: true },
        hasExplicitBotFolds: true,
        collapsedProjectKeys: {}
      },
      defaultOpenBotKey: botRefKey(bot),
      forceSubscribedBotKeys: new Set([secondBot.botKey])
    })
    expect(forced.has(secondBot.botKey)).toBe(true)
    expect(
      resolveMinimalSidebarExpandedBotKeys({
        subscribedBotKeys: userOpen,
        groups: botGroups.groups,
        view: 'bots',
        query: ''
      }).has(secondBot.botKey)
    ).toBe(false)
  })
})
