import { describe, expect, it } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'

import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'

import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { getFolderWorkspaceHostId } from '../../../../shared/folder-workspaces/folder-workspace-host-id'
import { getFolderWorkspaceWorktree } from '../../../../shared/folder-workspaces/folder-workspace-worktree'
import type { ProjectGroup } from '../../../../shared/project/groups/project-group-types'
import type { Project } from '../../../../shared/project/project-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'

import { buildDeviceDescriptors, buildMinimalSidebarRepoIndex } from './minimal-sidebar-devices'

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

import type { MinimalSidebarBotSummary } from './minimal-sidebar-types'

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

describe('minimal-sidebar project bindings and workspace host identity', () => {
  it('binds each Topic to its project and keeps settled fused Topics in the archive', () => {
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

  it('scopes nested SSH sessions to their paired host and preserves folder aliases', () => {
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
})
