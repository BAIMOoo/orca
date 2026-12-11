import { describe, expect, it } from 'vitest'

import type {
  AiVaultListResult,
  AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'

import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'

import type { Repo } from '../../../../shared/repository/repo-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'

import { buildMinimalSidebarRepoIndex } from './minimal-sidebar-devices'

import { buildProjectCatalog, repoProjectKey } from './minimal-sidebar-project-catalog'
import { buildProjectTreeView } from './minimal-sidebar-project-tree'
import type { MinimalSidebarClosedSession } from './minimal-sidebar-types'
import {
  buildVaultProjectLookup,
  chunkAiVaultScopePaths,
  findExternallyDeletedClosedSessionKeys,
  mapAiVaultResultToClosedSessions
} from './minimal-sidebar-vault-history'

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

describe('minimal-sidebar Vault projection and reconciliation', () => {
  it('B6/B7: includes child branch paths & remote hosts in vault lookup, separates local/paired twins, and detects externally deleted sessions', () => {
    const localRepo = makeRepo('repo-1', 'Local Orca', '/local/orca')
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

    // Identical repo IDs on different hosts must resolve to the matching project.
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
})
