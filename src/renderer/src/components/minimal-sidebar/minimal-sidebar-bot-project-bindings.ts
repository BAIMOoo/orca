import {
  getRepoExecutionHostId,
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { normalizeRuntimePathForComparison } from '../../../../shared/file-access/cross-platform-path'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { Project, ProjectHostSetup } from '../../../../shared/project/project-types'
import { composeWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import type { Worktree } from '../../../../shared/worktree/types'
import {
  lookupWorktreeRepo,
  resolveWorktreeHostId,
  type MinimalSidebarRepoIndex
} from './minimal-sidebar-devices'
import type { MinimalSidebarProjectDescriptor } from './minimal-sidebar-project-catalog'
import type { MinimalSidebarBotSummary } from './minimal-sidebar-types'

export type MinimalSidebarBotProjectBinding = {
  /** Projects directly bound to the Bot itself (`projectId`, `home.folderPath`, or `handedPairedWorkspaces`). */
  readonly botLevelProjectKeys: readonly string[]
  /** Chat-specific project bindings resolved via `tree.workspaceChats` so multi-project Bots never broadcast Topic A into Project B (B8). */
  readonly chatProjectKeysByChatId: ReadonlyMap<string, readonly string[]>
  /** Union of all bound projects (used to decide which Bots need chat-tree subscriptions in Mode C). */
  readonly allBoundProjectKeys: readonly string[]
}

function repoKey(hostId: ExecutionHostId, repoId: string): string {
  return `repo:${hostId}\u0000${repoId}`
}

function resolveWorkerProjectKey(
  worker: Worktree,
  repoIndex: MinimalSidebarRepoIndex,
  catalogKeySet: ReadonlySet<string>,
  projectInfoByWorktreeIdentity?: ReadonlyMap<string, { readonly projectKey: string }>
): string | null {
  const workerHostId = resolveWorktreeHostId(worker, repoIndex)
  const identity = composeWorktreeHostIdentity(workerHostId, worker.id)
  const indexed = projectInfoByWorktreeIdentity?.get(identity)
  if (indexed && catalogKeySet.has(indexed.projectKey)) {
    return indexed.projectKey
  }
  const repo = lookupWorktreeRepo(worker, workerHostId, repoIndex)
  const key = repoKey(repo ? getRepoExecutionHostId(repo) : workerHostId, worker.repoId)
  return catalogKeySet.has(key) ? key : null
}

/**
 * Resolves both Bot-level and per-chat Project bindings (B8):
 * - Includes `storeProject.sourceRepoIds` AND `storeProject.members[].repoId`.
 * - Matches both Git repos AND plain `FolderWorkspace` entries in `handedPairedWorkspaces`.
 * - Maps each worker worktree through `workspaceChats` onto its owning chat ONLY, preventing cross-project broadcast.
 */
export function resolveBotProjectBindings(input: {
  readonly bot: MinimalSidebarBotSummary
  readonly home?: FolderWorkspace
  readonly workerWorktrees: readonly Worktree[]
  readonly workspaceChats?: Readonly<Record<string, string>>
  readonly catalog: readonly MinimalSidebarProjectDescriptor[]
  readonly projectInfoByWorktreeIdentity?: ReadonlyMap<string, { readonly projectKey: string }>
  readonly storeProjects: readonly Project[]
  readonly projectHostSetups: readonly ProjectHostSetup[]
  readonly repoIndex: MinimalSidebarRepoIndex
}): MinimalSidebarBotProjectBinding {
  const {
    bot,
    home,
    workerWorktrees,
    workspaceChats,
    catalog,
    projectInfoByWorktreeIdentity,
    storeProjects,
    projectHostSetups,
    repoIndex
  } = input
  const catalogKeySet = new Set(catalog.map((project) => project.projectKey))
  const botLevel = new Set<string>()
  const allBound = new Set<string>()
  const chatSets = new Map<string, Set<string>>()

  const addChatBinding = (chatId: string, projectKey: string): void => {
    allBound.add(projectKey)
    const set = chatSets.get(chatId)
    if (set) {
      set.add(projectKey)
    } else {
      chatSets.set(chatId, new Set([projectKey]))
    }
  }

  const boundProjectId = bot.bot.projectId ?? home?.projectId
  if (boundProjectId) {
    const directKey = repoKey(bot.hostId, boundProjectId)
    if (catalogKeySet.has(directKey)) {
      botLevel.add(directKey)
      allBound.add(directKey)
    }
    for (const setup of projectHostSetups) {
      if (setup.projectId === boundProjectId && setup.hostId === bot.hostId && setup.repoId) {
        const key = repoKey(bot.hostId, setup.repoId)
        if (catalogKeySet.has(key)) {
          botLevel.add(key)
          allBound.add(key)
        }
      }
    }
    const storeProject = storeProjects.find((entry) => entry.id === boundProjectId)
    const memberRepoIds = (storeProject?.members ?? [])
      .map((member) => member.repoId?.trim())
      .filter((id): id is string => Boolean(id))
    for (const repoId of [...(storeProject?.sourceRepoIds ?? []), ...memberRepoIds]) {
      const key = repoKey(bot.hostId, repoId)
      if (catalogKeySet.has(key)) {
        botLevel.add(key)
        allBound.add(key)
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
        botLevel.add(project.projectKey)
        allBound.add(project.projectKey)
      }
    }
  }

  for (const handed of bot.bot.handedPairedWorkspaces ?? []) {
    const handedHost = toRuntimeExecutionHostId(handed.environmentId)
    const handedChatId = workspaceChats?.[handed.worktreeId]
    const indexed = projectInfoByWorktreeIdentity?.get(
      composeWorktreeHostIdentity(handedHost, handed.worktreeId)
    )
    if (indexed && catalogKeySet.has(indexed.projectKey)) {
      if (handedChatId) {
        addChatBinding(handedChatId, indexed.projectKey)
      } else {
        botLevel.add(indexed.projectKey)
        allBound.add(indexed.projectKey)
      }
      continue
    }
    for (const project of catalog) {
      if (project.hostId !== handedHost) {
        continue
      }
      const matchesRepo = Boolean(
        project.repo && handed.worktreeId.startsWith(`${project.repo.id}::`)
      )
      const matchesFolder = project.primaryWorktreeId === handed.worktreeId
      if (matchesRepo || matchesFolder) {
        if (handedChatId) {
          addChatBinding(handedChatId, project.projectKey)
        } else {
          botLevel.add(project.projectKey)
          allBound.add(project.projectKey)
        }
      }
    }
  }

  const workerProjectByWorktreeId = new Map<string, string>()
  for (const worker of workerWorktrees) {
    if (worker.isArchived) {
      continue
    }
    const key = resolveWorkerProjectKey(
      worker,
      repoIndex,
      catalogKeySet,
      projectInfoByWorktreeIdentity
    )
    if (!key) {
      continue
    }
    workerProjectByWorktreeId.set(worker.id, key)
    allBound.add(key)
    const ownerChatId = workspaceChats?.[worker.id]
    if (ownerChatId) {
      addChatBinding(ownerChatId, key)
    }
  }

  if (workspaceChats) {
    for (const [workspaceId, chatId] of Object.entries(workspaceChats)) {
      const fromWorker = workerProjectByWorktreeId.get(workspaceId)
      if (fromWorker) {
        addChatBinding(chatId, fromWorker)
        continue
      }
      const fromCatalog = projectInfoByWorktreeIdentity?.get(
        composeWorktreeHostIdentity(bot.hostId, workspaceId)
      )
      if (fromCatalog && catalogKeySet.has(fromCatalog.projectKey)) {
        addChatBinding(chatId, fromCatalog.projectKey)
      }
    }
  }

  const chatProjectKeysByChatId = new Map<string, readonly string[]>()
  for (const [chatId, set] of chatSets) {
    chatProjectKeysByChatId.set(chatId, [...set])
  }

  return {
    botLevelProjectKeys: [...botLevel],
    chatProjectKeysByChatId,
    allBoundProjectKeys: [...allBound]
  }
}

/** Backwards-compatible summary helper returning the union of all bound Project keys for a Bot. */
export function resolveBotBoundProjectKeys(input: {
  readonly bot: MinimalSidebarBotSummary
  readonly home?: FolderWorkspace
  readonly workerWorktrees: readonly Worktree[]
  readonly workspaceChats?: Readonly<Record<string, string>>
  readonly catalog: readonly MinimalSidebarProjectDescriptor[]
  readonly projectInfoByWorktreeIdentity?: ReadonlyMap<string, { readonly projectKey: string }>
  readonly storeProjects: readonly Project[]
  readonly projectHostSetups: readonly ProjectHostSetup[]
  readonly repoIndex: MinimalSidebarRepoIndex
}): readonly string[] {
  return resolveBotProjectBindings(input).allBoundProjectKeys
}
