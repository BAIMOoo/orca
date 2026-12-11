import {
  getRepoExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { normalizeRuntimePathForComparison } from '../../../../shared/file-access/cross-platform-path'
import { getFolderWorkspaceHostId } from '../../../../shared/folder-workspaces/folder-workspace-host-id'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { ProjectGroup } from '../../../../shared/project/groups/project-group-types'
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
import type { MinimalSidebarProject } from './minimal-sidebar-types'

export {
  resolveBotBoundProjectKeys,
  resolveBotProjectBindings,
  type MinimalSidebarBotProjectBinding
} from './minimal-sidebar-bot-project-bindings'

export type MinimalSidebarProjectDescriptor = Omit<
  MinimalSidebarProject,
  'sessions' | 'highestStatus' | 'counts'
>

export type MinimalSidebarWorktreeProjectInfo = {
  readonly projectKey: string
  readonly projectName: string
  /** Canonical device-scope hostId of the owning Project (aligns paired-HUB SSH worktrees to `runtime:<hub>` — B11). */
  readonly hostId: ExecutionHostId
  readonly workspaceId?: string
  readonly isFolder: boolean
}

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
  readonly projectInfoByWorktreeIdentity: ReadonlyMap<string, MinimalSidebarWorktreeProjectInfo>
} {
  const projects: MinimalSidebarProjectDescriptor[] = []
  const projectByKey = new Map<string, MinimalSidebarProjectDescriptor>()
  const projectInfoByWorktreeIdentity = new Map<string, MinimalSidebarWorktreeProjectInfo>()
  const emptyChildrenByProject = new Map<string, Worktree[]>()
  const mainWorktreeByProject = new Map<string, Worktree>()
  const repoProjectByHostPath = new Map<string, MinimalSidebarProjectDescriptor>()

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
    repoProjectByHostPath.set(
      `${hostId}\u0000${normalizeRuntimePathForComparison(repo.path)}`,
      descriptor
    )
  }

  for (const folder of input.folders) {
    if (folder.isArchived) {
      continue
    }
    const hostId = getFolderWorkspaceHostId(folder, input.projectGroups)
    const primaryWorktreeId = folderWorkspaceKey(folder.id)
    const folderIdentity = composeWorktreeHostIdentity(hostId, primaryWorktreeId)
    const normalizedPath = `${hostId}\u0000${normalizeRuntimePathForComparison(folder.folderPath)}`
    const matchingRepoProject = repoProjectByHostPath.get(normalizedPath)
    if (matchingRepoProject) {
      // Register deduped FolderWorkspace identity alias onto the matching Repo project so open folder chats stay visible (B12/B6).
      projectInfoByWorktreeIdentity.set(folderIdentity, {
        projectKey: matchingRepoProject.projectKey,
        projectName: matchingRepoProject.name,
        hostId: matchingRepoProject.hostId,
        workspaceId: primaryWorktreeId,
        isFolder: true
      })
      continue
    }
    const key = folderProjectKey(hostId, folder.id)
    if (projectByKey.has(key)) {
      continue
    }
    const name =
      folder.name.trim() || folder.folderPath.split(/[\\/]/).findLast(Boolean) || folder.id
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
    projectInfoByWorktreeIdentity.set(folderIdentity, {
      projectKey: key,
      projectName: name,
      hostId,
      workspaceId: primaryWorktreeId,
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
      hostId: project.hostId,
      workspaceId: wt.id,
      isFolder: project.sourceKind === 'folder'
    })
    if (wt.isMainWorktree) {
      mainWorktreeByProject.set(key, wt)
    } else if (
      !(wt.botOwner && !wt.botOwner.released) &&
      !input.activeWorktreeIdentities.has(identity)
    ) {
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
