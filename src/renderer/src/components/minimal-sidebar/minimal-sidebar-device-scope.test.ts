import { describe, expect, it } from 'vitest'

import type { Bot } from '../../../../shared/bot-types'

import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'
import { buildBotSummaries, buildHostScopedBotPreviewFacts } from './minimal-sidebar-bot-summaries'
import {
  buildDeviceDescriptors,
  buildMinimalSidebarRepoIndex,
  lookupWorktreeRepo,
  resolveWorktreeHostId
} from './minimal-sidebar-devices'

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

describe('minimal-sidebar device scope', () => {
  it('keeps configured SSH hosts in scope when connected, unhidden, or owning projects', () => {
    const id = 'ssh:git-kk-id'
    const scope: Parameters<typeof buildDeviceDescriptors>[0] = {
      environments: [],
      sshTargetLabels: new Map([['git-kk-id', 'git-kk.r']]),
      sshConfigTargetIds: new Set(['git-kk-id']),
      bots: [],
      worktrees: [],
      repoIndex: buildMinimalSidebarRepoIndex([]),
      hostLabels: new Map(),
      offlineHostIds: new Set([id]),
      localDeviceLabel: 'Local'
    }
    expect(buildDeviceDescriptors(scope).hidden).toEqual([
      expect.objectContaining({ id, hiddenReason: 'auto-ssh-config' })
    ])
    expect(
      buildDeviceDescriptors({ ...scope, offlineHostIds: new Set() }).visible.map((d) => d.id)
    ).toEqual(['local', id])
    expect(
      buildDeviceDescriptors({ ...scope, unhiddenHostIds: [id] }).visible.map((d) => d.id)
    ).toEqual(['local', id])
    const repo: Repo = {
      id: 'app',
      displayName: 'App',
      path: '/srv/app',
      addedAt: 1,
      badgeColor: '',
      connectionId: 'git-kk-id'
    }
    expect(buildDeviceDescriptors({ ...scope, repos: [repo] }).visible.map((d) => d.id)).toEqual([
      'local',
      id
    ])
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
})
