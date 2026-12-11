import {
  getRepoExecutionHostId,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { normalizeRuntimePathForComparison } from '../../../../shared/file-access/cross-platform-path'
import { getFolderWorkspaceHostId } from '../../../../shared/folder-workspaces/folder-workspace-host-id'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../shared/project/groups/project-group-types'
import type { Project, ProjectHostSetup } from '../../../../shared/project/project-types'
import type { Repo } from '../../../../shared/repository/repo-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import { getRepoMainWorktreeId } from '../../../../shared/worktree/id'
import type { Worktree } from '../../../../shared/worktree/types'
import {
  lookupWorktreeRepo,
  resolveDeviceLabel,
  resolveWorktreeHostId,
  type MinimalSidebarRepoIndex
} from './minimal-sidebar-devices'
import type { MinimalSidebarBotSummary, MinimalSidebarProject } from './minimal-sidebar-types'

export type MinimalSidebarProjectDescriptor = Omit<
  MinimalSidebarProject,
  'sessions' | 'highestStatus' | 'counts'
>

export function repoProjectKey(hostId: ExecutionHostId, repoId: string): string {
  return `repo:${hostId}\u0000${repoId}`
}

export function folderProjectKey(hostId: ExecutionHostId, folderId: string): string {
  return `folder:${hostId}\u0000${folderId}`
}

export function buildProjectCatalog(input: {
  readonly repos: readonly Repo[]
  readonly folders: readonly FolderWorkspace[]
  readonly projectGroups: readonly ProjectGroup[]
  readonly worktrees: readonly Worktree[]
  readonly activeWorktreeIdentities: ReadonlySet<string>
  readonly repoIndex: MinimalSidebarRepoIndex
  readonly hostLabels: ReadonlyMap<ExecutionHostId, string>
  readonly deviceAliases?: Readonly<Record<string, string>>
  readonly localDeviceLabel: string
}): {
  readonly projects: readonly MinimalSidebarProjectDescriptor[]
  readonly projectInfoByWorktreeIdentity: ReadonlyMap<
    string,
    { readonly projectKey: string; readonly projectName: string; readonly isFolder: boolean }
  >
} {
  const projects: MinimalSidebarProjectDescriptor[] = []
  const projectByKey = new Map<string, MinimalSidebarProjectDescriptor>()
  const projectInfoByWorktreeIdentity = new Map<
    string,
    { readonly projectKey: string; readonly projectName: string; readonly isFolder: boolean }
  >()
  const emptyChildrenByProject = new Map<string, Worktree[]>()
  const mainWorktreeByProject = new Map<string, Worktree>()
  const repoPathsByHost = new Set<string>()

  for (const repo of input.repos) {
    if (repo.hiddenAt) {
      continue
    }
    const hostId = getRepoExecutionHostId(repo)
    const key = repoProjectKey(hostId, repo.id)
    if (projectByKey.has(key)) {
      continue
    }
    const name = repo.displayName.trim() || repo.path.split(/[\\/]/).findLast(Boolean) || repo.id
    repoPathsByHost.add(`${hostId}\u0000${normalizeRuntimePathForComparison(repo.path)}`)
    const descriptor: MinimalSidebarProjectDescriptor = {
      projectKey: key,
      sourceKind: 'repo',
      repo,
      name,
      path: repo.path,
      hostId,
      hostLabel: resolveDeviceLabel(
        hostId,
        input.hostLabels,
        input.localDeviceLabel,
        input.deviceAliases
      ),
      primaryWorktreeId: getRepoMainWorktreeId(repo),
      emptyChildWorktrees: [],
      lastActivityAt: repo.addedAt ?? 0
    }
    projectByKey.set(key, descriptor)
    projects.push(descriptor)
  }

  for (const folder of input.folders) {
    if (folder.isArchived) {
      continue
    }
    const hostId = getFolderWorkspaceHostId(folder, input.projectGroups)
    const normalizedPath = `${hostId}\u0000${normalizeRuntimePathForComparison(folder.folderPath)}`
    if (repoPathsByHost.has(normalizedPath)) {
      continue
    }
    const key = folderProjectKey(hostId, folder.id)
    if (projectByKey.has(key)) {
      continue
    }
    const name =
      folder.name.trim() || folder.folderPath.split(/[\\/]/).findLast(Boolean) || folder.id
    const primaryWorktreeId = folderWorkspaceKey(folder.id)
    const descriptor: MinimalSidebarProjectDescriptor = {
      projectKey: key,
      sourceKind: 'folder',
      folder,
      name,
      path: folder.folderPath,
      hostId,
      hostLabel: resolveDeviceLabel(
        hostId,
        input.hostLabels,
        input.localDeviceLabel,
        input.deviceAliases
      ),
      primaryWorktreeId,
      emptyChildWorktrees: [],
      lastActivityAt: folder.lastActivityAt || folder.updatedAt || folder.createdAt || 0
    }
    projectByKey.set(key, descriptor)
    projects.push(descriptor)
    projectInfoByWorktreeIdentity.set(composeWorktreeHostIdentity(hostId, primaryWorktreeId), {
      projectKey: key,
      projectName: name,
      isFolder: true
    })
  }

  for (const wt of input.worktrees) {
    if (wt.isArchived) {
      continue
    }
    const hostId = resolveWorktreeHostId(wt, input.repoIndex)
    const identity = composeWorktreeHostIdentity(hostId, wt.id)
    if (projectInfoByWorktreeIdentity.has(identity)) {
      continue
    }
    const repo = lookupWorktreeRepo(wt, hostId, input.repoIndex)
    const repoHost = repo ? getRepoExecutionHostId(repo) : hostId
    const key = repoProjectKey(repoHost, wt.repoId)
    const project = projectByKey.get(key)
    if (!project) {
      continue
    }
    projectInfoByWorktreeIdentity.set(identity, {
      projectKey: key,
      projectName: project.name,
      isFolder: project.sourceKind === 'folder'
    })
    if (wt.isMainWorktree) {
      mainWorktreeByProject.set(key, wt)
    } else if (!input.activeWorktreeIdentities.has(identity)) {
      const list = emptyChildrenByProject.get(key)
      if (list) {
        list.push(wt)
      } else {
        emptyChildrenByProject.set(key, [wt])
      }
    }
  }

  return {
    projects: projects.map((project) => {
      const mainWt = mainWorktreeByProject.get(project.projectKey)
      const emptyChildren = emptyChildrenByProject.get(project.projectKey) ?? []
      return {
        ...project,
        primaryWorktreeId: mainWt?.id ?? project.primaryWorktreeId,
        emptyChildWorktrees: emptyChildren
      }
    }),
    projectInfoByWorktreeIdentity
  }
}

/**
 * Resolves concrete Project keys bound to a Bot via explicit `projectId`, matching home path,
 * or active worker worktrees / handed paired workspaces. Personal standalone bots return `[]`.
 */
export function resolveBotBoundProjectKeys(input: {
  readonly bot: MinimalSidebarBotSummary
  readonly home?: FolderWorkspace
  readonly workerWorktrees: readonly Worktree[]
  readonly catalog: readonly MinimalSidebarProjectDescriptor[]
  readonly storeProjects: readonly Project[]
  readonly projectHostSetups: readonly ProjectHostSetup[]
  readonly repoIndex: MinimalSidebarRepoIndex
}): readonly string[] {
  const { bot, home, workerWorktrees, catalog, storeProjects, projectHostSetups, repoIndex } = input
  const catalogKeySet = new Set(catalog.map((project) => project.projectKey))
  const matched = new Set<string>()

  const boundProjectId = bot.bot.projectId ?? home?.projectId
  if (boundProjectId) {
    const directKey = repoProjectKey(bot.hostId, boundProjectId)
    if (catalogKeySet.has(directKey)) {
      matched.add(directKey)
    }
    for (const setup of projectHostSetups) {
      if (setup.projectId === boundProjectId && setup.hostId === bot.hostId && setup.repoId) {
        const key = repoProjectKey(bot.hostId, setup.repoId)
        if (catalogKeySet.has(key)) {
          matched.add(key)
        }
      }
    }
    const storeProject = storeProjects.find((entry) => entry.id === boundProjectId)
    for (const repoId of storeProject?.sourceRepoIds ?? []) {
      const key = repoProjectKey(bot.hostId, repoId)
      if (catalogKeySet.has(key)) {
        matched.add(key)
      }
    }
  }

  if (home?.folderPath) {
    const normHome = normalizeRuntimePathForComparison(home.folderPath)
    for (const project of catalog) {
      if (
        project.hostId === bot.hostId &&
        normalizeRuntimePathForComparison(project.path) === normHome
      ) {
        matched.add(project.projectKey)
      }
    }
  }

  for (const worker of workerWorktrees) {
    if (worker.isArchived) {
      continue
    }
    const workerHostId = resolveWorktreeHostId(worker, repoIndex)
    const repo = lookupWorktreeRepo(worker, workerHostId, repoIndex)
    const key = repoProjectKey(repo ? getRepoExecutionHostId(repo) : workerHostId, worker.repoId)
    if (catalogKeySet.has(key)) {
      matched.add(key)
    }
  }

  for (const handed of bot.bot.handedPairedWorkspaces ?? []) {
    const handedHost = toRuntimeExecutionHostId(handed.environmentId)
    for (const project of catalog) {
      if (
        project.hostId === handedHost &&
        project.repo &&
        handed.worktreeId.startsWith(`${project.repo.id}::`)
      ) {
        matched.add(project.projectKey)
      }
    }
  }

  return [...matched]
}
