// @vitest-environment happy-dom

import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  AiVaultListArgs,
  AiVaultListResult,
  AiVaultSession
} from '../../../../shared/ai-vault/contracts/ai-vault-types'

import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

import {
  readMinimalSidebarPrefs,
  recordMinimalSidebarClosedSessions,
  resetMinimalSidebarPrefsForTest
} from './minimal-sidebar-prefs'
import type { MinimalSidebarProjectDescriptor } from './minimal-sidebar-project-catalog'
import type { MinimalSidebarClosedSession } from './minimal-sidebar-types'

import { useMinimalSidebarAiVaultClosedSessions } from './use-minimal-sidebar-ai-vault-sessions'
function setWindowApi(api: Record<string, unknown>): void {
  Object.defineProperty(window, 'api', { configurable: true, value: api })
}
function makeProjectDescriptor(
  id: string,
  path: string,
  hostId: ExecutionHostId = 'local'
): MinimalSidebarProjectDescriptor {
  return {
    projectKey: `repo:${hostId}\u0000${id}`,
    sourceKind: 'repo',
    name: id,
    path,
    hostId,
    hostLabel: hostId === 'local' ? 'Local' : hostId,
    primaryWorktreeId: `${id}::main`,
    emptyChildWorktrees: [],
    lastActivityAt: 100
  }
}
function makeVaultSession(
  overrides: Partial<AiVaultSession> & { sessionId: string }
): AiVaultSession {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal AiVaultSession fixture.
  return {
    id: `v:${overrides.sessionId}`,
    agent: 'codex',
    title: `Title ${overrides.sessionId}`,
    cwd: '/work/orca',
    filePath: `/vault/${overrides.sessionId}.jsonl`,
    executionHostId: 'local',
    messageCount: 2,
    previewMessages: [{ role: 'user', text: 'hello' }],
    queuedMessageCount: 0,
    subagentTranscriptCount: 0,
    resumeCommand: `codex resume ${overrides.sessionId}`,
    subagent: null,
    updatedAt: new Date(5_000).toISOString(),
    modifiedAt: new Date(5_000).toISOString(),
    ...overrides
  } as unknown as AiVaultSession
}

function makeClosedSession(
  sessionId: string,
  path: string,
  ts: number,
  extra: Partial<MinimalSidebarClosedSession> = {}
): MinimalSidebarClosedSession {
  return {
    sessionId,
    workspaceId: 'orca::main',
    hostId: 'local',
    projectKey: 'repo:local\u0000orca',
    projectName: 'orca',
    title: `Title ${sessionId}`,
    path,
    lastActivityAt: ts,
    closedAt: ts,
    ...extra
  }
}
describe('minimal-sidebar Vault scans', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
  })

  afterEach(() => {
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
    Reflect.deleteProperty(window, 'api')
  })
  it('recovers a session in the last chunk of a 513-path scope', async () => {
    const projects513 = Array.from({ length: 513 }, (_, idx) =>
      makeProjectDescriptor(`proj-${idx}`, `/work/proj-${idx}`, 'local')
    )
    const seenPaths = new Set<string>()
    const listSessionsSpy = vi.fn((args: AiVaultListArgs): Promise<AiVaultListResult> => {
      if ((args.scopePaths?.length ?? 0) > 64) {
        return Promise.reject(new Error('Too many Vault scope paths'))
      }
      for (const scopePath of args.scopePaths ?? []) {
        seenPaths.add(scopePath)
      }
      const includes513 = (args.scopePaths ?? []).includes('/work/proj-512')
      return Promise.resolve({
        sessions: includes513
          ? [
              makeVaultSession({
                sessionId: 'sess-513',
                cwd: '/work/proj-512',
                resumeCommand: 'claude --resume sess-513'
              })
            ]
          : [],
        issues: [],
        scannedAt: new Date(10_000).toISOString()
      })
    })
    setWindowApi({ aiVault: { listSessions: listSessionsSpy } })

    const emptyDeleted = new Set<string>()
    const { result, unmount } = renderHook(() =>
      useMinimalSidebarAiVaultClosedSessions({
        enabled: true,
        activeDevice: 'all',
        projects: projects513,
        deletedSessionKeys: emptyDeleted
      })
    )
    await vi.waitFor(() => {
      expect(result.current.vaultSessions.map((s) => s.sessionId)).toEqual(['sess-513'])
    })
    expect(seenPaths.size).toBe(513)
    expect(seenPaths.has('/work/proj-64')).toBe(true)
    unmount()
  })
  it('N2 + B7: reconciles an external deletion and preserves history for an unloaded Folder Workspace', async () => {
    const repoA = makeProjectDescriptor('repo-a', '/work/repo-a', 'local')
    const repoADeletedKey = 'session:local\u0000repo-a-gone'
    const folderBKeepKey = 'session:local\u0000folder-b-unloaded'
    const storedPartial: Record<string, MinimalSidebarClosedSession> = {
      [repoADeletedKey]: makeClosedSession('repo-a-gone', '/work/repo-a', 4_000, {
        workspaceId: 'repo-a::main',
        projectKey: repoA.projectKey,
        projectName: 'repo-a'
      }),
      [folderBKeepKey]: makeClosedSession('folder-b-unloaded', '/work/folder-b', 4_000, {
        workspaceId: 'folder:fw-b',
        projectKey: 'folder:local\u0000fw-b',
        projectName: 'Folder B'
      })
    }
    recordMinimalSidebarClosedSessions(Object.entries(storedPartial))

    const partialListSpy = vi.fn((): Promise<AiVaultListResult> =>
      Promise.resolve({ sessions: [], issues: [], scannedAt: new Date(10_000).toISOString() })
    )
    setWindowApi({ aiVault: { listSessions: partialListSpy } })
    const emptyDeleted = new Set<string>()
    const partialHook = renderHook(() =>
      useMinimalSidebarAiVaultClosedSessions({
        enabled: true,
        activeDevice: 'all',
        projects: [repoA],
        deletedSessionKeys: emptyDeleted,
        storedClosedSessions: storedPartial
      })
    )
    await vi.waitFor(() => {
      expect(partialHook.result.current.reconciledDropKeys.has(repoADeletedKey)).toBe(true)
    })
    expect(partialHook.result.current.reconciledDropKeys.has(folderBKeepKey)).toBe(false)
    expect(readMinimalSidebarPrefs().closedSessions[repoADeletedKey]).toBeUndefined()
    expect(readMinimalSidebarPrefs().closedSessions[folderBKeepKey]).toBeDefined()
    partialHook.unmount()
  })
  it('B7: mixed-provider finite scan (200 Codex + 1 earlier Claude = 201) defers missing 201st Codex to unlimited verification, keeps surviving Codex, and deletes only truly absent keys', async () => {
    const project = makeProjectDescriptor('orca', '/work/orca', 'local')
    const nov1Start = Date.parse('2026-11-01T10:00:00.000Z')
    const oct31 = Date.parse('2026-10-31T10:00:00.000Z')

    // 201 live Codex sessions (codex-0 is earliest at Nov 1 10:00 UTC) + 1 earlier Claude at Oct 31 10:00 UTC.
    const codex201 = Array.from({ length: 201 }, (_, idx) => {
      const iso = new Date(nov1Start + idx * 60_000).toISOString()
      return makeVaultSession({
        sessionId: `codex-${idx}`,
        agent: 'codex',
        cwd: '/work/orca',
        updatedAt: iso,
        modifiedAt: iso
      })
    })
    const claudeEarlier = makeVaultSession({
      sessionId: 'claude-earlier',
      agent: 'claude',
      cwd: '/work/orca',
      resumeCommand: 'claude --resume claude-earlier',
      updatedAt: new Date(oct31).toISOString(),
      modifiedAt: new Date(oct31).toISOString()
    })

    // Finite scan returns newest 200 Codex (codex-1..200) + 1 earlier Claude = 201 rows; codex-0 is omitted.
    const finiteSessions = [...codex201.slice(1), claudeEarlier]
    const unlimitedSessions = [...codex201, claudeEarlier]

    const survivingCodexKey = 'session:local\u0000codex-0'
    const deletedCodexKey = 'session:local\u0000codex-deleted'
    const stored: Record<string, MinimalSidebarClosedSession> = {
      [survivingCodexKey]: makeClosedSession('codex-0', '/work/orca', nov1Start, {
        agent: 'codex',
        providerSessionId: 'codex-0'
      }),
      [deletedCodexKey]: makeClosedSession('codex-deleted', '/work/orca', nov1Start + 120_000, {
        agent: 'codex',
        providerSessionId: 'codex-deleted'
      })
    }
    recordMinimalSidebarClosedSessions(Object.entries(stored))

    const verification = Promise.withResolvers<AiVaultListResult>()
    const verificationStarted = vi.fn()
    const listSessions = (args: AiVaultListArgs): Promise<AiVaultListResult> => {
      if (args.unlimited) {
        verificationStarted()
        return verification.promise
      }
      return Promise.resolve({
        sessions: finiteSessions,
        issues: [],
        scannedAt: new Date(nov1Start + 999_000).toISOString()
      })
    }
    setWindowApi({ aiVault: { listSessions } })

    const emptyDeleted = new Set<string>()
    const projects = [project]
    const hook = renderHook(() =>
      useMinimalSidebarAiVaultClosedSessions({
        enabled: true,
        activeDevice: 'all',
        projects,
        deletedSessionKeys: emptyDeleted,
        storedClosedSessions: stored
      })
    )
    await vi.waitFor(() => {
      expect(verificationStarted).toHaveBeenCalled()
    })
    expect(Object.keys(readMinimalSidebarPrefs().closedSessions).sort()).toEqual([
      survivingCodexKey,
      deletedCodexKey
    ])
    await act(async () => {
      verification.resolve({
        sessions: unlimitedSessions,
        issues: [],
        scannedAt: new Date(nov1Start + 999_000).toISOString()
      })
    })
    expect(hook.result.current.reconciledDropKeys.has(deletedCodexKey)).toBe(true)
    expect(hook.result.current.reconciledDropKeys.has(survivingCodexKey)).toBe(false)
    expect(readMinimalSidebarPrefs().closedSessions[survivingCodexKey]).toBeDefined()
    expect(readMinimalSidebarPrefs().closedSessions[deletedCodexKey]).toBeUndefined()
    hook.unmount()

    // Error safety: if unlimited verification reports a host issue, neither key is pruned.
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
    recordMinimalSidebarClosedSessions(Object.entries(stored))
    const errSpy = vi.fn((args: AiVaultListArgs): Promise<AiVaultListResult> =>
      Promise.resolve({
        sessions: args.unlimited ? [] : finiteSessions,
        issues: args.unlimited
          ? [
              // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal scan issue fixture.
              {
                agent: 'codex',
                kind: 'host',
                executionHostId: 'local',
                path: '/work/orca',
                message: 'read failed'
              } as unknown as AiVaultListResult['issues'][number]
            ]
          : [],
        scannedAt: new Date(nov1Start + 999_000).toISOString()
      })
    )
    setWindowApi({ aiVault: { listSessions: errSpy } })
    const errHook = renderHook(() =>
      useMinimalSidebarAiVaultClosedSessions({
        enabled: true,
        activeDevice: 'all',
        projects,
        deletedSessionKeys: emptyDeleted,
        storedClosedSessions: stored
      })
    )
    await act(async () => {})
    expect(readMinimalSidebarPrefs().closedSessions[survivingCodexKey]).toBeDefined()
    expect(readMinimalSidebarPrefs().closedSessions[deletedCodexKey]).toBeDefined()
    errHook.unmount()
  })

  it('restarts a cancelled scan and ignores its stale result', async () => {
    let resolveFirst!: (val: unknown) => void
    const listSessionsSpy = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve
          })
      )
      .mockResolvedValueOnce({
        sessions: [
          {
            id: 'v1',
            executionHostId: 'local',
            agent: 'claude',
            sessionId: 's-recovered',
            title: 'Recovered',
            cwd: '/work/orca',
            branch: null,
            filePath: '/f',
            updatedAt: '2026-12-11T00:00:00Z',
            modifiedAt: '2026-12-11T00:00:00Z',
            messageCount: 1,
            previewMessages: [],
            resumeCommand: '',
            structuredSession: { sessionId: 's-recovered', workspaceId: 'repo::main' }
          }
        ],
        issues: [],
        scannedAt: '2026-12-11T00:00:00Z'
      })
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { aiVault: { listSessions: listSessionsSpy } }
    })
    const catalog = [
      {
        projectKey: 'repo:local\u0000repo',
        sourceKind: 'repo' as const,
        name: 'Orca',
        path: '/work/orca',
        hostId: 'local' as const,
        hostLabel: 'Local',
        primaryWorktreeId: 'repo::main',
        emptyChildWorktrees: [],
        lastActivityAt: 100
      }
    ]
    const emptySet = new Set<string>()
    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useMinimalSidebarAiVaultClosedSessions({
          enabled,
          projects: catalog,
          deletedSessionKeys: emptySet
        }),
      { initialProps: { enabled: true } }
    )
    // Collapse before promise resolves, then resolve the stale first request.
    rerender({ enabled: false })
    await act(async () => {
      resolveFirst({ sessions: [], issues: [], scannedAt: '' })
      await Promise.resolve()
    })
    // Reopen MUST retry and populate results!
    rerender({ enabled: true })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(result.current.vaultSessions.map((s) => s.sessionId)).toEqual(['s-recovered'])
  })
})
