// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ChatMarginBriefModelOption,
  ChatMarginBriefState,
  ChatMarginManualNote,
  ChatMarginMemoRecord,
  SessionLineageResult
} from './chat-margins-contracts'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { computeChatMarginLayout } from './chat-margins-geometry'
import { getChatMarginsCopy, type ChatMarginsLocale } from './chat-margins-i18n'
import { resetUnsupportedLineageHostsForTest } from './chat-margins-lineage'
import {
  buildSessionMemoCreatedDisplay,
  formatMemoCreatedDetail,
  formatMemoCreatedShort,
  formatMemoRelativeAge,
  normalizeSessionCreatedAt,
  resolveCurrentSessionCreatedAt
} from './chat-margins-memo-time'
import { SessionMemoPanel } from './SessionMemoPanel'

const callRuntimeRpcMock = vi.fn()
const emptyWorkersMap = new Map()
const emptyBotTree = { chats: [] }
const fakeFeed = {
  subscribe: () => () => undefined,
  getNamingRevision: () => 0,
  getNamingSnapshot: () => new Map()
}

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => callRuntimeRpcMock(...args)
}))

vi.mock('@/runtime/native-chat/status/structured-agent-session-status-feed', () => ({
  getStructuredAgentSessionStatusFeed: () => fakeFeed
}))

vi.mock('@/lib/orchestration-session-workers', () => ({
  useOrchestrationSessionsWorkers: () => emptyWorkersMap
}))

vi.mock('@/components/bots/use-bot-chat-tree', () => ({
  useBotChatTree: () => emptyBotTree
}))

import { useChatMarginLineage } from './use-chat-margin-lineage'

const emptyRoster = new Map()
const EMPTY_NOTES: readonly ChatMarginManualNote[] = []
const EMPTY_MODELS: readonly ChatMarginBriefModelOption[] = []
const localTarget: RuntimeClientTarget = { kind: 'local' }
const remoteTarget: RuntimeClientTarget = { kind: 'environment', environmentId: 'env-remote-1' }

function localEpoch(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second = 0
): number {
  return new Date(year, month - 1, day, hour, minute, second, 0).getTime()
}

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeLineageNode(
  overrides: Partial<SessionLineageResult['nodes'][number]> & {
    id: string
    sessionId: string | null
  }
): SessionLineageResult['nodes'][number] {
  return {
    parentId: null,
    kind: 'root',
    dispatchId: null,
    botItemId: null,
    workspaceId: 'wt-1',
    environmentId: null,
    label: 'Session',
    meta: '',
    status: 'idle',
    createdAt: null,
    isCurrent: false,
    ...overrides
  }
}

function MemoCreatedPanelHarness({
  locale = 'zh',
  sessionKey = 'local:sess-1',
  sessionCreatedAt = null,
  sessionCreatedAtLoading = false,
  collapsed = false,
  lifted = false,
  generating = false,
  brief = null,
  notes = EMPTY_NOTES,
  preClearMemo = null,
  models = EMPTY_MODELS,
  containerWidth = 1440,
  containerHeight = 800,
  rightPillCompact = false,
  onChangeCollapsed
}: {
  locale?: ChatMarginsLocale
  sessionKey?: string
  sessionCreatedAt?: number | null
  sessionCreatedAtLoading?: boolean
  collapsed?: boolean
  lifted?: boolean
  generating?: boolean
  brief?: ChatMarginBriefState | null
  notes?: readonly ChatMarginManualNote[]
  preClearMemo?: ChatMarginMemoRecord | null
  models?: readonly ChatMarginBriefModelOption[]
  containerWidth?: number
  containerHeight?: number
  rightPillCompact?: boolean
  onChangeCollapsed?: (collapsed: boolean) => void
}) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const copy = getChatMarginsCopy(locale)
  const baseGeometry = computeChatMarginLayout({
    containerWidth,
    containerHeight,
    contentMaxWidthCss: '46rem'
  })
  const geometry = rightPillCompact
    ? { ...baseGeometry, canDockRight: false, rightPillCompact: true }
    : baseGeometry

  return (
    <div
      ref={rootRef}
      style={{ position: 'relative', width: containerWidth, height: containerHeight }}
    >
      <SessionMemoPanel
        rootRef={rootRef}
        sessionKey={sessionKey}
        sessionCreatedAt={sessionCreatedAt}
        sessionCreatedAtLoading={sessionCreatedAtLoading}
        geometry={geometry}
        isVisible
        collapsed={collapsed}
        lifted={lifted}
        floatingPosition={lifted ? { left: 420, top: 120 } : null}
        preferredModelId={null}
        brief={brief}
        notes={notes}
        preClearMemo={preClearMemo}
        preClearCarried={false}
        generating={generating}
        errorMessage={null}
        models={models}
        copy={copy}
        onLoadModels={vi.fn()}
        onSelectModelId={vi.fn()}
        onChangeCollapsed={onChangeCollapsed ?? vi.fn()}
        onCommitFloatingPosition={vi.fn()}
        onResetDock={vi.fn()}
        onTriggerBrief={vi.fn()}
        onAddNote={vi.fn()}
        onUpdateNote={vi.fn()}
        onDeleteNote={vi.fn()}
        onCarryOverPreClear={vi.fn()}
      />
    </div>
  )
}

function LineageLoadingProbe({
  target = localTarget,
  sessionId,
  isVisible = true
}: {
  target?: RuntimeClientTarget
  sessionId: string
  isVisible?: boolean
}) {
  const copy = getChatMarginsCopy('zh')
  const { tree, loading, degraded } = useChatMarginLineage({
    target,
    sessionId,
    worktreeId: 'wt-1',
    bot: null,
    subagentRoster: emptyRoster,
    isVisible,
    currentTitle: '当前会话',
    currentIsWorking: false,
    copy
  })
  const createdAt = resolveCurrentSessionCreatedAt(tree, sessionId)
  return (
    <div
      data-probe="true"
      data-loading={String(loading)}
      data-degraded={String(degraded)}
      data-created-at={createdAt === null ? 'null' : String(createdAt)}
    />
  )
}

describe('chat-margins memo session created-at (Item 106)', () => {
  beforeEach(() => {
    callRuntimeRpcMock.mockReset()
    resetUnsupportedLineageHostsForTest()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('formats same-year, cross-year, full second-level local detail, and clock-skew-safe relative ages in zh and en', () => {
    const zh = getChatMarginsCopy('zh')
    const en = getChatMarginsCopy('en')
    const nowMs = localEpoch(2026, 12, 18, 15, 42, 16)
    const sameYearMs = localEpoch(2026, 12, 18, 9, 42, 16)
    const singleDigitDayMs = localEpoch(2026, 1, 5, 7, 3, 9)
    const crossYearMs = localEpoch(2025, 12, 18, 9, 42, 16)

    expect(formatMemoCreatedShort(sameYearMs, nowMs, zh)).toBe('创建于 12-18 09:42')
    expect(formatMemoCreatedShort(sameYearMs, nowMs, en)).toBe('Created Dec 18, 09:42')
    expect(formatMemoCreatedShort(singleDigitDayMs, nowMs, zh)).toBe('创建于 01-05 07:03')
    expect(formatMemoCreatedShort(singleDigitDayMs, nowMs, en)).toBe('Created Jan 5, 07:03')
    expect(formatMemoCreatedShort(crossYearMs, nowMs, zh)).toBe('创建于 2025-12-18 09:42')
    expect(formatMemoCreatedShort(crossYearMs, nowMs, en)).toBe('Created 2025-12-18 09:42')

    expect(formatMemoCreatedDetail(sameYearMs, nowMs, zh)).toBe(
      '会话创建时间：2026-12-18 09:42:16（6 小时前）'
    )
    expect(formatMemoCreatedDetail(sameYearMs, nowMs, en)).toBe(
      'Session created: 2026-12-18 09:42:16 (6h ago)'
    )

    // Clock-skew protection: remote host clock slightly ahead never produces negative text or NaN.
    expect(formatMemoRelativeAge(nowMs + 120_000, nowMs, zh)).toBe('刚刚')
    expect(formatMemoRelativeAge(nowMs + 120_000, nowMs, en)).toBe('just now')
    expect(formatMemoRelativeAge(nowMs - 30_000, nowMs, zh)).toBe('刚刚')
    expect(formatMemoRelativeAge(nowMs - 15 * 60_000, nowMs, zh)).toBe('15 分钟前')
    expect(formatMemoRelativeAge(nowMs - 15 * 60_000, nowMs, en)).toBe('15m ago')
    expect(formatMemoRelativeAge(nowMs - 3 * 86_400_000, nowMs, zh)).toBe('3 天前')
    expect(formatMemoRelativeAge(nowMs - 3 * 86_400_000, nowMs, en)).toBe('3d ago')
    expect(formatMemoRelativeAge(nowMs - 364 * 86_400_000, nowMs, zh)).toBe('11 个月前')
    expect(formatMemoRelativeAge(nowMs - 364 * 86_400_000, nowMs, en)).toBe('11mo ago')
    expect(formatMemoRelativeAge(crossYearMs, nowMs, zh)).toBe('1 年前')
    expect(formatMemoRelativeAge(crossYearMs, nowMs, en)).toBe('1y ago')

    expect(normalizeSessionCreatedAt(null)).toBeNull()
    expect(normalizeSessionCreatedAt(0)).toBeNull()
    expect(normalizeSessionCreatedAt(-100)).toBeNull()
    expect(normalizeSessionCreatedAt(Number.NaN)).toBeNull()
    expect(normalizeSessionCreatedAt(Number.POSITIVE_INFINITY)).toBeNull()
    expect(
      buildSessionMemoCreatedDisplay({ createdAt: null, loading: true, nowMs, copy: zh })
    ).toEqual({
      state: 'loading',
      shortLabel: '',
      detail: null,
      isoDateTime: null
    })
    expect(
      buildSessionMemoCreatedDisplay({ createdAt: null, loading: false, nowMs, copy: en })
    ).toEqual({
      state: 'unknown',
      shortLabel: 'Created time unknown',
      detail: 'Created time unknown',
      isoDateTime: null
    })
  })

  it('resolves createdAt strictly from currentNodeId + sessionId and never falls back to rootId for worker or fork nodes', () => {
    const rootCreatedAt = localEpoch(2026, 12, 1, 8, 0, 0)
    const workerCreatedAt = localEpoch(2026, 12, 18, 9, 42, 16)
    const workerTree = {
      currentNodeId: 'worker-node',
      nodes: [
        makeLineageNode({
          id: 'root-node',
          kind: 'root',
          sessionId: 'root-sid',
          createdAt: rootCreatedAt,
          isCurrent: false
        }),
        makeLineageNode({
          id: 'worker-node',
          parentId: 'root-node',
          kind: 'worker',
          sessionId: 'worker-sid',
          dispatchId: 'disp-1',
          createdAt: workerCreatedAt,
          isCurrent: true
        })
      ]
    }

    expect(resolveCurrentSessionCreatedAt(workerTree, 'worker-sid')).toBe(workerCreatedAt)
    // Mismatched sessionId must never borrow another node's createdAt.
    expect(resolveCurrentSessionCreatedAt(workerTree, 'root-sid')).toBeNull()
    expect(resolveCurrentSessionCreatedAt(workerTree, 'other-sid')).toBeNull()

    // Fork child with missing createdAt must return null instead of borrowing rootId's createdAt.
    const forkMissingTree = {
      currentNodeId: 'fork-node',
      nodes: [
        makeLineageNode({
          id: 'root-node',
          kind: 'root',
          sessionId: 'root-sid',
          createdAt: rootCreatedAt,
          isCurrent: false
        }),
        makeLineageNode({
          id: 'fork-node',
          parentId: 'root-node',
          kind: 'fork',
          sessionId: 'fork-sid',
          createdAt: null,
          isCurrent: true
        })
      ]
    }
    expect(resolveCurrentSessionCreatedAt(forkMissingTree, 'fork-sid')).toBeNull()
  })

  it('tracks useChatMarginLineage loading cleanly across settle, session switch, host switch, unsupported host, and empty sessionId', async () => {
    const rootCreated = localEpoch(2026, 12, 10, 10, 0, 0)
    const s1Created = localEpoch(2026, 12, 18, 9, 42, 16)
    const s2Created = localEpoch(2026, 12, 18, 11, 15, 0)

    const d1 = createDeferred<SessionLineageResult>()
    const d2 = createDeferred<SessionLineageResult>()
    const dRemote = createDeferred<SessionLineageResult>()
    const dNull = createDeferred<SessionLineageResult>()
    const dTransient = createDeferred<SessionLineageResult>()

    callRuntimeRpcMock
      .mockReturnValueOnce(d1.promise)
      .mockReturnValueOnce(d2.promise)
      .mockReturnValueOnce(dRemote.promise)
      .mockReturnValueOnce(dNull.promise)
      .mockReturnValueOnce(dTransient.promise)
      .mockResolvedValue({
        rootId: '',
        currentNodeId: '',
        nodes: [],
        clearedFromSessionId: null,
        truncated: false
      })

    const { container, rerender } = render(<LineageLoadingProbe sessionId="sess-1" />)
    const readProbe = () => container.querySelector<HTMLElement>('[data-probe="true"]')!.dataset

    // Initial RPC in flight -> loading=true, no fabricated timestamp.
    expect(readProbe().loading).toBe('true')
    expect(readProbe().createdAt).toBe('null')

    // Resolves with fork child: loading flips false and uses current node's own createdAt.
    await act(async () => {
      d1.resolve({
        rootId: 'root',
        currentNodeId: 'sess-1',
        clearedFromSessionId: null,
        truncated: false,
        nodes: [
          makeLineageNode({ id: 'root', sessionId: 'root', createdAt: rootCreated }),
          makeLineageNode({
            id: 'sess-1',
            parentId: 'root',
            kind: 'fork',
            sessionId: 'sess-1',
            createdAt: s1Created,
            isCurrent: true
          })
        ]
      })
      await d1.promise
    })
    expect(readProbe().loading).toBe('false')
    expect(readProbe().createdAt).toBe(String(s1Created))

    // Switching sessionId immediately resets loading=true and clears prior session timestamp.
    rerender(<LineageLoadingProbe sessionId="sess-2" />)
    expect(readProbe().loading).toBe('true')
    expect(readProbe().createdAt).toBe('null')

    await act(async () => {
      d2.resolve({
        rootId: 'sess-2',
        currentNodeId: 'sess-2',
        clearedFromSessionId: null,
        truncated: false,
        nodes: [
          makeLineageNode({
            id: 'sess-2',
            sessionId: 'sess-2',
            createdAt: s2Created,
            isCurrent: true
          })
        ]
      })
      await d2.promise
    })
    expect(readProbe().loading).toBe('false')
    expect(readProbe().createdAt).toBe(String(s2Created))

    // Switching execution host with the same sessionId immediately resets loading and never leaks local timestamp.
    rerender(<LineageLoadingProbe target={remoteTarget} sessionId="sess-2" />)
    expect(readProbe().loading).toBe('true')
    expect(readProbe().createdAt).toBe('null')

    // Remote host returns method_not_found -> settles loading=false and marks host unsupported.
    await act(async () => {
      dRemote.reject(Object.assign(new Error('method_not_found'), { code: 'method_not_found' }))
      await dRemote.promise.catch(() => undefined)
    })
    expect(readProbe().loading).toBe('false')
    expect(readProbe().createdAt).toBe('null')

    // Subsequent sessions on the known-unsupported host settle immediately (loading=false).
    rerender(<LineageLoadingProbe target={remoteTarget} sessionId="sess-3" />)
    expect(readProbe().loading).toBe('false')
    expect(readProbe().createdAt).toBe('null')

    // Supported host returning a valid node with createdAt=null still settles loading=false.
    rerender(<LineageLoadingProbe target={localTarget} sessionId="sess-null" />)
    expect(readProbe().loading).toBe('true')
    await act(async () => {
      dNull.resolve({
        rootId: 'sess-null',
        currentNodeId: 'sess-null',
        clearedFromSessionId: null,
        truncated: false,
        nodes: [
          makeLineageNode({
            id: 'sess-null',
            sessionId: 'sess-null',
            createdAt: null,
            isCurrent: true
          })
        ]
      })
      await dNull.promise
    })
    expect(readProbe().loading).toBe('false')
    expect(readProbe().createdAt).toBe('null')

    // Transient RPC failure also settles loading=false without marking the host unsupported.
    rerender(<LineageLoadingProbe target={localTarget} sessionId="sess-err" />)
    expect(readProbe().loading).toBe('true')
    await act(async () => {
      dTransient.reject(new Error('ETIMEDOUT'))
      await dTransient.promise.catch(() => undefined)
    })
    expect(readProbe().loading).toBe('false')
    expect(readProbe().createdAt).toBe('null')

    // Empty sessionId never reports loading=true.
    rerender(<LineageLoadingProbe target={localTarget} sessionId="" />)
    expect(readProbe().loading).toBe('false')
    rerender(<LineageLoadingProbe target={localTarget} sessionId="   " />)
    expect(readProbe().loading).toBe('false')
  })

  it('persists created time across empty, manual-notes, AI-brief, post-/clear, and lifted states while pinning ops on generating and model menu open', () => {
    vi.useFakeTimers()
    const nowMs = localEpoch(2026, 12, 18, 15, 42, 16)
    const createdAt = localEpoch(2026, 12, 18, 9, 42, 16)
    vi.setSystemTime(nowMs)

    const zhCopy = getChatMarginsCopy('zh')
    const expectedShort = '创建于 12-18 09:42'
    const expectedDetail = '会话创建时间：2026-12-18 09:42:16（6 小时前）'
    const models: ChatMarginBriefModelOption[] = [
      {
        id: 'm1',
        agentId: 'codex',
        model: 'gpt-5.4-mini',
        label: 'Codex Mini',
        isDefault: true,
        leavesCliHistory: false
      },
      {
        id: 'm2',
        agentId: 'claude',
        model: 'haiku',
        label: 'Claude Haiku',
        isDefault: false,
        leavesCliHistory: true
      }
    ]

    // 1. Empty state (no brief, no notes): created time is shown, head title combines detail + drag hint.
    const { container, rerender } = render(
      <MemoCreatedPanelHarness sessionCreatedAt={createdAt} models={models} />
    )
    const panel = () => container.querySelector<HTMLElement>('[data-session-memo-panel]')!
    const head = () => container.querySelector<HTMLElement>('[data-session-memo-head="true"]')!
    const createdEl = () => container.querySelector<HTMLElement>('[data-memo-created-at="true"]')

    expect(panel().classList.contains('is-created-swap')).toBe(true)
    expect(panel().classList.contains('is-ops-pinned')).toBe(false)
    expect(createdEl()?.textContent).toBe(expectedShort)
    expect(createdEl()?.getAttribute('title')).toBe(expectedDetail)
    expect(createdEl()?.getAttribute('aria-label')).toBe(expectedDetail)
    expect(head().getAttribute('title')).toContain(expectedDetail)
    expect(head().getAttribute('title')).toContain(zhCopy.memoDragTitle)

    // Action buttons remain in DOM (never display:none/visibility:hidden) so keyboard Tab reaches them.
    const pickerBtn = container.querySelector<HTMLButtonElement>(
      '[data-memo-model-picker-btn="true"]'
    )!
    expect(pickerBtn).not.toBeNull()
    expect(container.querySelector('[data-memo-ai-brief-btn="true"]')).not.toBeNull()
    expect(container.querySelector('[data-memo-collapse-btn="true"]')).not.toBeNull()

    // 2. Opening model menu pins ops; closing model menu releases pin.
    fireEvent.click(pickerBtn)
    expect(panel().classList.contains('is-ops-pinned')).toBe(true)
    expect(container.querySelector('[data-memo-model-menu="true"]')).not.toBeNull()
    fireEvent.click(pickerBtn)
    expect(panel().classList.contains('is-ops-pinned')).toBe(false)

    // 3. Generating state pins ops while created time stays mounted for return to rest.
    rerender(<MemoCreatedPanelHarness sessionCreatedAt={createdAt} models={models} generating />)
    expect(panel().classList.contains('is-ops-pinned')).toBe(true)
    expect(createdEl()?.textContent).toBe(expectedShort)

    // 4. Manual notes + AI brief + preClearMemo (/clear) + lifted frosted state all retain createdAt.
    const preClearMemo: ChatMarginMemoRecord = {
      schemaVersion: 1,
      storageKey: 'local:sess-1',
      executionHostId: 'local',
      sessionId: 'sess-1',
      brief: {
        text: '旧段简介',
        generatedAt: localEpoch(2026, 12, 18, 12, 0, 0),
        agentId: 'codex',
        model: 'gpt-5.4-mini',
        sourceMessageCount: 5
      },
      notes: [
        {
          id: 'old',
          text: '旧便签',
          createdAt: localEpoch(2026, 12, 18, 12, 0, 0),
          updatedAt: localEpoch(2026, 12, 18, 12, 0, 0)
        }
      ],
      updatedAt: localEpoch(2026, 12, 18, 12, 0, 0)
    }
    rerender(
      <MemoCreatedPanelHarness
        sessionCreatedAt={createdAt}
        lifted
        brief={null}
        preClearMemo={preClearMemo}
        notes={[
          { id: 'n1', text: '清空后新便签', createdAt: nowMs - 10_000, updatedAt: nowMs - 10_000 }
        ]}
      />
    )
    expect(panel().dataset.sessionMemoPanel).toBe('lifted')
    expect(panel().classList.contains('is-lifted')).toBe(true)
    expect(panel().classList.contains('is-ops-pinned')).toBe(false)
    expect(createdEl()?.textContent).toBe(expectedShort)
    expect(createdEl()?.getAttribute('title')).toBe(expectedDetail)
  })

  it('keeps silent placeholder while loading, degrades to unknown once settled, and handles collapsed and narrow pill triggers', () => {
    vi.useFakeTimers()
    const nowMs = localEpoch(2026, 12, 18, 15, 42, 16)
    const createdAt = localEpoch(2026, 12, 18, 9, 42, 16)
    vi.setSystemTime(nowMs)

    const zhCopy = getChatMarginsCopy('zh')
    const expectedDetailZh = '会话创建时间：2026-12-18 09:42:16（6 小时前）'

    // Loading state: silent placeholder without flashing unknown.
    const { container, rerender } = render(
      <MemoCreatedPanelHarness sessionCreatedAt={null} sessionCreatedAtLoading />
    )
    const createdEl = () => container.querySelector<HTMLElement>('[data-memo-created-at="true"]')
    expect(createdEl()?.dataset.memoCreatedState).toBe('loading')
    expect(createdEl()?.textContent).toBe('')
    expect(createdEl()?.getAttribute('aria-hidden')).toBe('true')
    expect(container.querySelector('[data-session-memo-head="true"]')?.getAttribute('title')).toBe(
      zhCopy.memoDragTitle
    )

    // Settled with null createdAt: degrades safely to unknown in ZH and EN.
    rerender(<MemoCreatedPanelHarness sessionCreatedAt={null} sessionCreatedAtLoading={false} />)
    expect(createdEl()?.dataset.memoCreatedState).toBe('unknown')
    expect(createdEl()?.textContent).toBe('创建时间未知')
    expect(createdEl()?.getAttribute('title')).toBe('创建时间未知')
    expect(createdEl()?.getAttribute('aria-label')).toBe('创建时间未知')

    rerender(
      <MemoCreatedPanelHarness
        locale="en"
        sessionCreatedAt={null}
        sessionCreatedAtLoading={false}
      />
    )
    expect(createdEl()?.textContent).toBe('Created time unknown')
    expect(createdEl()?.getAttribute('aria-label')).toBe('Created time unknown')

    // Wide collapsed pill: stays compact (title + Expand only), full createdAt in head title.
    rerender(<MemoCreatedPanelHarness sessionCreatedAt={createdAt} collapsed />)
    const collapsedPanel = container.querySelector<HTMLElement>('[data-session-memo-panel]')!
    expect(collapsedPanel.classList.contains('is-collapsed')).toBe(true)
    expect(collapsedPanel.classList.contains('is-created-swap')).toBe(false)
    expect(createdEl()).toBeNull()
    expect(container.querySelector('[data-memo-collapse-btn="true"]')?.textContent).toBe(
      zhCopy.memoExpand
    )
    expect(
      container.querySelector('[data-session-memo-head="true"]')?.getAttribute('title')
    ).toContain(expectedDetailZh)

    // Narrow text trigger attaches full createdAt in title and opens floating card with createdAt in head.
    rerender(
      <MemoCreatedPanelHarness
        sessionCreatedAt={createdAt}
        containerWidth={600}
        containerHeight={700}
      />
    )
    const narrowBtn = container.querySelector<HTMLButtonElement>(
      '[data-session-memo-trigger="true"]'
    )!
    expect(narrowBtn).not.toBeNull()
    expect(narrowBtn.getAttribute('title')).toBe(expectedDetailZh)
    fireEvent.click(narrowBtn)
    expect(container.querySelector('[data-session-memo-panel="lifted"]')).not.toBeNull()
    expect(createdEl()?.textContent).toBe('创建于 12-18 09:42')

    // Compact icon trigger keeps region label + full createdAt in title.
    rerender(
      <MemoCreatedPanelHarness
        sessionKey="local:sess-compact"
        sessionCreatedAt={createdAt}
        containerWidth={420}
        containerHeight={700}
        rightPillCompact
      />
    )
    const compactBtn = container.querySelector<HTMLButtonElement>(
      '[data-session-memo-trigger="true"]'
    )!
    expect(compactBtn.getAttribute('title')).toBe(`${zhCopy.memoRegionLabel} · ${expectedDetailZh}`)
  })

  it('enforces single-line ellipsis, tabular-nums, keyboard-safe swap without display:none/visibility:hidden, and @media (hover: none) fallback in CSS', () => {
    const css = readFileSync(resolve(__dirname, 'chat-margins.css'), 'utf8')
    const createdBlock = css.match(/\.orca-cm-memo-created\s*\{([\s\S]*?)\}/)?.[1] ?? ''
    expect(createdBlock).toContain('white-space: nowrap;')
    expect(createdBlock).toContain('overflow: hidden;')
    expect(createdBlock).toContain('text-overflow: ellipsis;')
    expect(createdBlock).toContain('font-variant-numeric: tabular-nums;')

    const restingOpsBlock =
      css.match(
        /\.orca-cm-memo\.is-created-swap:not\(\.is-collapsed\)\s+\.orca-cm-memo-ops\s*\{([\s\S]*?)\}/
      )?.[1] ?? ''
    expect(restingOpsBlock).toContain('opacity: 0;')
    expect(restingOpsBlock).toContain('pointer-events: none;')
    expect(restingOpsBlock).not.toContain('display: none')
    expect(restingOpsBlock).not.toContain('visibility: hidden')

    expect(css).toMatch(/\.orca-cm-memo-head:focus-within\s+\.orca-cm-memo-ops/)
    expect(css).toContain('.orca-cm-memo.is-created-swap:not(.is-collapsed).is-ops-pinned')

    const touchBlock = css.match(/@media\s*\(hover:\s*none\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''
    expect(touchBlock).toContain('.orca-cm-memo-ops')
    expect(touchBlock).toContain('opacity: 1;')
    expect(touchBlock).toContain('.orca-cm-memo-created')
    expect(touchBlock).toContain('opacity: 0;')
  })

  it('preserves collapse toggle DOM identity and focus across wide docked collapse and expand transitions (B2)', () => {
    const createdAt = localEpoch(2026, 12, 18, 9, 42, 16)
    const models: ChatMarginBriefModelOption[] = [
      {
        id: 'm1',
        agentId: 'codex',
        model: 'gpt-5.4-mini',
        label: 'Codex Mini',
        isDefault: true,
        leavesCliHistory: false
      },
      {
        id: 'm2',
        agentId: 'claude',
        model: 'haiku',
        label: 'Claude Haiku',
        isDefault: false,
        leavesCliHistory: true
      }
    ]

    function StatefulWideMemo() {
      const [collapsed, setCollapsed] = useState(false)
      return (
        <MemoCreatedPanelHarness
          locale="en"
          sessionCreatedAt={createdAt}
          models={models}
          collapsed={collapsed}
          onChangeCollapsed={setCollapsed}
        />
      )
    }

    const { container } = render(<StatefulWideMemo />)
    const initialToggle = container.querySelector<HTMLButtonElement>(
      '[data-memo-collapse-btn="true"]'
    )!
    expect(initialToggle).not.toBeNull()
    expect(initialToggle.textContent).toBe('Hide')

    initialToggle.focus()
    expect(document.activeElement).toBe(initialToggle)

    fireEvent.click(initialToggle)
    const afterCollapseToggle = container.querySelector<HTMLButtonElement>(
      '[data-memo-collapse-btn="true"]'
    )
    expect(afterCollapseToggle).toBe(initialToggle)
    expect(afterCollapseToggle?.textContent).toBe('Expand')
    expect(document.activeElement).toBe(initialToggle)
    expect(container.querySelector('[data-memo-created-at="true"]')).toBeNull()

    fireEvent.click(initialToggle)
    const afterExpandToggle = container.querySelector<HTMLButtonElement>(
      '[data-memo-collapse-btn="true"]'
    )
    expect(afterExpandToggle).toBe(initialToggle)
    expect(afterExpandToggle?.textContent).toBe('Hide')
    expect(document.activeElement).toBe(initialToggle)
    expect(
      container.querySelector('[data-session-memo-head="true"]')?.contains(document.activeElement)
    ).toBe(true)
    expect(container.querySelector('[data-memo-created-at="true"]')).not.toBeNull()
  })
})
