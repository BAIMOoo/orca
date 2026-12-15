// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ChatMarginBriefModelOption,
  ChatMarginGenerateBriefResult,
  ChatMarginGetMemoResult,
  ChatMarginMemoRecord,
  ChatMarginSaveMemoResult,
  ChatMarginsBridgeApi,
  ChatMarginsMemoUpdatedEvent
} from './chat-margins-contracts'
import { resetFallbackChatMarginsStoreForTest } from './chat-margins-bridge'
import { computeChatMarginLayout } from './chat-margins-geometry'
import { getChatMarginsCopy } from './chat-margins-i18n'
import {
  CHAT_MARGINS_PREFS_STORAGE_KEY,
  readChatMarginsPrefs,
  resetChatMarginsPrefsForTest,
  resetChatMarginMemoDock,
  setChatMarginMemoCollapsed,
  setChatMarginMemoFloatingPosition,
  setChatMarginPreferredBriefModelId,
  useChatMarginsPrefs
} from './chat-margins-prefs'
import { SessionMemoPanel } from './SessionMemoPanel'
import { useChatMarginMemo } from './use-chat-margin-memo'

const copy = getChatMarginsCopy('zh')

function makeRect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({ left, top, width, height })
  }
}

function MemoHarness({
  sessionId,
  clearedFromSessionId = null,
  clearCount = 0,
  containerWidth = 1440,
  containerHeight = 800,
  contentMaxWidthCss = '46rem'
}: {
  sessionId: string
  clearedFromSessionId?: string | null
  clearCount?: number
  containerWidth?: number
  containerHeight?: number
  contentMaxWidthCss?: string
}) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const prefs = useChatMarginsPrefs()
  const geometry = computeChatMarginLayout({
    containerWidth,
    containerHeight,
    contentMaxWidthCss
  })
  const memo = useChatMarginMemo({
    executionHostId: 'local',
    sessionId,
    clearedFromSessionId,
    clearCount,
    messages: [],
    preferredModelId: prefs.preferredBriefModelId,
    isVisible: true,
    copy
  })
  return (
    <div
      ref={(node) => {
        rootRef.current = node
        if (node) {
          node.getBoundingClientRect = () => makeRect(0, 0, containerWidth, containerHeight)
        }
      }}
      style={{ position: 'relative', width: containerWidth, height: containerHeight }}
    >
      <SessionMemoPanel
        rootRef={rootRef}
        sessionKey={`local:${sessionId}`}
        geometry={geometry}
        isVisible
        collapsed={prefs.memoCollapsed}
        lifted={prefs.memoLifted}
        floatingPosition={prefs.memoPosition}
        preferredModelId={prefs.preferredBriefModelId}
        brief={memo.brief}
        notes={memo.notes}
        preClearMemo={memo.preClearMemo}
        preClearCarried={memo.preClearCarried}
        carrying={memo.carrying}
        hydrationStatus={memo.hydrationStatus}
        generating={memo.generating}
        errorMessage={memo.errorMessage}
        noteErrorMessage={memo.noteErrorMessage}
        loadErrorMessage={memo.loadErrorMessage}
        models={memo.models}
        copy={copy}
        onLoadModels={memo.loadModels}
        onRetryLoad={memo.retryLoad}
        onSelectModelId={setChatMarginPreferredBriefModelId}
        onChangeCollapsed={setChatMarginMemoCollapsed}
        onCommitFloatingPosition={setChatMarginMemoFloatingPosition}
        onResetDock={resetChatMarginMemoDock}
        onTriggerBrief={memo.triggerGenerateBrief}
        onAddNote={memo.addNote}
        onUpdateNote={memo.updateNote}
        onDeleteNote={memo.deleteNote}
        onCarryOverPreClear={memo.carryOverPreClearNotes}
      />
    </div>
  )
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

function installMockBridge(overrides: Partial<ChatMarginsBridgeApi>) {
  let mockUpdatedAt = 1000
  const listeners = new Set<(event: ChatMarginsMemoUpdatedEvent) => void>()
  const bridge: ChatMarginsBridgeApi = {
    getMemo: vi.fn().mockResolvedValue({ memo: null, preClearMemo: null }),
    saveMemo: vi.fn().mockImplementation(async (req) => {
      mockUpdatedAt += 10
      return {
        memo: {
          schemaVersion: 1,
          storageKey: `${req.executionHostId}:${req.sessionId}`,
          executionHostId: req.executionHostId,
          sessionId: req.sessionId,
          brief: req.brief ?? null,
          notes: req.notes ?? [],
          updatedAt: mockUpdatedAt
        }
      }
    }),
    deleteMemo: vi.fn().mockResolvedValue(undefined),
    generateBrief: vi.fn().mockResolvedValue({
      ok: false,
      errorCode: 'GENERATION_FAILED',
      message: 'mock'
    }),
    listBriefModels: vi.fn().mockResolvedValue([]),
    onMemoUpdated: vi.fn((listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }),
    ...overrides
  }
  Reflect.set(window, 'api', { chatMargins: bridge })
  return {
    bridge,
    emitMemoUpdated: (event: ChatMarginsMemoUpdatedEvent) => {
      for (const listener of listeners) {
        listener(event)
      }
    }
  }
}

describe('chat-margins-memo', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetChatMarginsPrefsForTest()
    resetFallbackChatMarginsStoreForTest()
    Reflect.deleteProperty(window, 'api')
  })

  afterEach(() => {
    cleanup()
    Reflect.deleteProperty(window, 'api')
  })

  it('lifts into frosted floating sheet on drag and resets to borderless dock on double-click', async () => {
    const memoMap: Record<string, ChatMarginMemoRecord> = {
      'session-a': {
        schemaVersion: 1,
        storageKey: 'local:session-a',
        executionHostId: 'local',
        sessionId: 'session-a',
        brief: {
          text: '会话 A 的精简背景简介。',
          generatedAt: 100,
          agentId: 'antigravity',
          model: 'flash',
          sourceMessageCount: 4
        },
        notes: [{ id: 'n1', text: '会话 A 手写记录', createdAt: 100, updatedAt: 100 }],
        updatedAt: 100
      },
      'session-b': {
        schemaVersion: 1,
        storageKey: 'local:session-b',
        executionHostId: 'local',
        sessionId: 'session-b',
        brief: {
          text: '会话 B 的精简背景简介。',
          generatedAt: 200,
          agentId: 'antigravity',
          model: 'flash',
          sourceMessageCount: 6
        },
        notes: [{ id: 'n2', text: '会话 B 手写记录', createdAt: 200, updatedAt: 200 }],
        updatedAt: 200
      }
    }
    installMockBridge({
      getMemo: vi.fn(async (req) => ({
        memo: memoMap[req.sessionId] ?? null,
        preClearMemo: null
      }))
    })

    const { container, rerender } = render(<MemoHarness sessionId="session-a" />)
    await screen.findByText('会话 A 手写记录')

    const panel = container.querySelector<HTMLElement>('[data-session-memo-panel]')!
    const head = container.querySelector<HTMLElement>('[data-session-memo-head="true"]')!
    expect(panel.dataset.sessionMemoPanel).toBe('docked')
    expect(panel.classList.contains('is-lifted')).toBe(false)

    panel.getBoundingClientRect = () => makeRect(1150, 54, 236, 200)

    // Drag across the center message column and release.
    fireEvent.pointerDown(head, { pointerId: 1, button: 0, clientX: 1180, clientY: 70 })
    fireEvent.pointerMove(head, { pointerId: 1, clientX: 520, clientY: 160 })
    expect(panel.classList.contains('is-lifted')).toBe(true)
    expect(panel.classList.contains('is-dragging')).toBe(true)
    fireEvent.pointerUp(head, { pointerId: 1, clientX: 520, clientY: 160 })

    expect(panel.dataset.sessionMemoPanel).toBe('lifted')
    expect(panel.classList.contains('is-lifted')).toBe(true)
    const persistedRaw = window.localStorage.getItem(CHAT_MARGINS_PREFS_STORAGE_KEY)
    expect(persistedRaw).not.toBeNull()
    const prefsAfterDrag = readChatMarginsPrefs()
    expect(prefsAfterDrag.memoLifted).toBe(true)
    expect(prefsAfterDrag.memoPosition).toEqual({ left: 490, top: 144 })

    // Switching sessions swaps content while keeping the global floating position.
    rerender(<MemoHarness sessionId="session-b" />)
    await screen.findByText('会话 B 手写记录')
    const panelB = container.querySelector<HTMLElement>('[data-session-memo-panel]')!
    expect(panelB.classList.contains('is-lifted')).toBe(true)
    expect(panelB.style.left).toBe('490px')
    expect(panelB.style.top).toBe('144px')

    // Double-clicking header resets immediately back to docked borderless right-margin state.
    fireEvent.doubleClick(container.querySelector<HTMLElement>('[data-session-memo-head="true"]')!)
    expect(panelB.dataset.sessionMemoPanel).toBe('docked')
    expect(panelB.classList.contains('is-lifted')).toBe(false)
    expect(readChatMarginsPrefs().memoLifted).toBe(false)
    expect(readChatMarginsPrefs().memoPosition).toBeNull()
  })

  it('renders Option A plain-text notes without checkboxes and preserves them on manual AI brief refresh', async () => {
    const preClearMemo: ChatMarginMemoRecord = {
      schemaVersion: 1,
      storageKey: 'local:old-session',
      executionHostId: 'local',
      sessionId: 'old-session',
      brief: {
        text: '清空前已完成协议冻结与布局设计。',
        generatedAt: 50,
        agentId: 'antigravity',
        model: 'flash',
        sourceMessageCount: 8
      },
      notes: [{ id: 'old-1', text: '清空前记住确认 Windows 路径', createdAt: 50, updatedAt: 50 }],
      updatedAt: 50
    }
    const initialMemo: ChatMarginMemoRecord = {
      schemaVersion: 1,
      storageKey: 'local:session-cur',
      executionHostId: 'local',
      sessionId: 'session-cur',
      brief: null,
      notes: [
        { id: 'n-1', text: '平时无框边注，拖动离纸浮起', createdAt: 100, updatedAt: 100 },
        { id: 'n-2', text: 'v3.3 六态等用一阵 v3.2 再做', createdAt: 101, updatedAt: 101 }
      ],
      updatedAt: 101
    }

    const { bridge } = installMockBridge({
      getMemo: vi.fn().mockResolvedValue({
        memo: initialMemo,
        preClearMemo,
        clearedInSession: false
      }),
      generateBrief: vi.fn().mockResolvedValue({
        ok: true,
        brief: {
          text: '正在实现宽屏留白区的图纸边注斜线树与方案 A 悬浮备忘，当前已完成单测验证。',
          generatedAt: 300,
          agentId: 'antigravity',
          model: 'flash',
          sourceMessageCount: 10
        },
        memo: {
          ...initialMemo,
          brief: {
            text: '正在实现宽屏留白区的图纸边注斜线树与方案 A 悬浮备忘，当前已完成单测验证。',
            generatedAt: 300,
            agentId: 'antigravity',
            model: 'flash',
            sourceMessageCount: 10
          }
        }
      })
    })

    const { container } = render(
      <MemoHarness sessionId="session-cur" clearedFromSessionId="old-session" />
    )

    await screen.findByText('平时无框边注，拖动离纸浮起')
    expect(screen.getByText('v3.3 六态等用一阵 v3.2 再做')).toBeDefined()

    // Strict Option A invariants: zero checkboxes, zero automatic AI brief calls on mount.
    expect(container.querySelectorAll('input[type="checkbox"]').length).toBe(0)
    expect(container.querySelectorAll('[role="checkbox"]').length).toBe(0)
    expect(bridge.generateBrief).not.toHaveBeenCalled()

    // Pre-/clear strip is visible because current brief is empty and preClearMemo exists.
    expect(container.querySelector('[data-memo-preclear-strip="true"]')).not.toBeNull()
    fireEvent.click(container.querySelector('[data-memo-preclear-carry-btn="true"]')!)
    await screen.findByText('清空前记住确认 Windows 路径')

    // Manual click on AI 简介 updates only the upper prose summary and preserves all manual notes.
    fireEvent.click(container.querySelector('[data-memo-ai-brief-btn="true"]')!)
    await waitFor(() => {
      expect(bridge.generateBrief).toHaveBeenCalledTimes(1)
    })
    await screen.findByText(
      '正在实现宽屏留白区的图纸边注斜线树与方案 A 悬浮备忘，当前已完成单测验证。'
    )
    expect(screen.getByText('平时无框边注，拖动离纸浮起')).toBeDefined()
    expect(screen.getByText('v3.3 六态等用一阵 v3.2 再做')).toBeDefined()
    expect(screen.getByText('清空前记住确认 Windows 路径')).toBeDefined()

    // Adding a note via Enter appends a new plain-text bullet note.
    const addInput = container.querySelector<HTMLInputElement>('[data-memo-add-input="true"]')!
    fireEvent.change(addInput, { target: { value: '补一条新的手写备忘' } })
    fireEvent.submit(addInput.closest('form')!)
    await screen.findByText('补一条新的手写备忘')
    expect(container.querySelectorAll('input[type="checkbox"]').length).toBe(0)
  })

  it('supports inline edit, delete, and degrades gracefully when bridge is absent', async () => {
    // No window.api.chatMargins installed: uses in-memory fallback without throwing.
    const { container } = render(<MemoHarness sessionId="offline-session" />)

    const addInput = container.querySelector<HTMLInputElement>('[data-memo-add-input="true"]')!
    fireEvent.change(addInput, { target: { value: '初始手写短句' } })
    fireEvent.submit(addInput.closest('form')!)
    const noteText = await screen.findByText('初始手写短句')

    // Click to inline edit and commit via Enter.
    fireEvent.click(noteText)
    const editor = container.querySelector<HTMLTextAreaElement>('textarea.orca-cm-plain-editor')!
    fireEvent.change(editor, { target: { value: '改写后的短句' } })
    fireEvent.keyDown(editor, { key: 'Enter' })
    await screen.findByText('改写后的短句')

    // Click AI 简介 without native bridge: renders inline fallback error instead of crashing.
    fireEvent.click(container.querySelector('[data-memo-ai-brief-btn="true"]')!)
    await screen.findByText('未找到可用的轻量模型，请先登录任意受支持的 Agent。')

    // Delete the edited note.
    fireEvent.click(screen.getByRole('button', { name: '删除这条备忘' }))
    expect(screen.queryByText('改写后的短句')).toBeNull()
  })

  it('blocks writes until hydrated, preserves notes after AI failure during load, and isolates read errors across sessions (B1)', async () => {
    const deferredLoadA = createDeferred<ChatMarginGetMemoResult>()
    let failSessionB = true
    const memoA: ChatMarginMemoRecord = {
      schemaVersion: 1,
      storageKey: 'local:session-a',
      executionHostId: 'local',
      sessionId: 'session-a',
      brief: {
        text: 'A 的已有简介',
        generatedAt: 100,
        agentId: 'antigravity',
        model: 'flash',
        sourceMessageCount: 4
      },
      notes: [{ id: 'a-1', text: 'A 的已有旧短句', createdAt: 100, updatedAt: 100 }],
      updatedAt: 100
    }
    const memoB: ChatMarginMemoRecord = {
      schemaVersion: 1,
      storageKey: 'local:session-b',
      executionHostId: 'local',
      sessionId: 'session-b',
      brief: null,
      notes: [{ id: 'b-1', text: 'B 的恢复短句', createdAt: 200, updatedAt: 200 }],
      updatedAt: 200
    }

    const { bridge } = installMockBridge({
      getMemo: vi.fn(async (req) => {
        if (req.sessionId === 'session-a') {
          return deferredLoadA.promise
        }
        if (failSessionB) {
          throw new Error('EIO read failed')
        }
        return { memo: memoB, preClearMemo: null }
      }),
      generateBrief: vi.fn().mockResolvedValue({
        ok: false,
        errorCode: 'GENERATION_FAILED',
        message: 'failed'
      })
    })

    const { container, rerender } = render(<MemoHarness sessionId="session-a" />)
    const addInput = container.querySelector<HTMLInputElement>('[data-memo-add-input="true"]')!
    expect(addInput.disabled).toBe(true)

    // Attempted submit during initial loading must NOT write and clobber saved notes.
    fireEvent.change(addInput, { target: { value: '未水合前输入' } })
    fireEvent.submit(addInput.closest('form')!)
    expect(bridge.saveMemo).not.toHaveBeenCalled()

    // Triggering a failing AI brief while getMemo is still in flight must NOT skip notes hydration.
    fireEvent.click(container.querySelector('[data-memo-ai-brief-btn="true"]')!)
    await screen.findByText('AI 简介生成失败，请稍后重试。')

    await act(async () => {
      deferredLoadA.resolve({ memo: memoA, preClearMemo: null })
      await deferredLoadA.promise
    })
    await screen.findByText('A 的已有旧短句')
    expect(addInput.disabled).toBe(false)

    // Switch to session-b whose read fails: session-a data must NOT leak and writing must stay locked.
    rerender(<MemoHarness sessionId="session-b" />)
    await waitFor(() => {
      expect(container.querySelector('[data-memo-load-error="true"]')).not.toBeNull()
    })
    expect(screen.queryByText('A 的已有旧短句')).toBeNull()
    expect(screen.queryByText('A 的已有简介')).toBeNull()
    expect(
      container.querySelector<HTMLInputElement>('[data-memo-add-input="true"]')!.disabled
    ).toBe(true)
    expect(bridge.saveMemo).not.toHaveBeenCalled()

    // Retrying once I/O recovers hydrates session-b cleanly and unlocks editing.
    failSessionB = false
    fireEvent.click(container.querySelector('[data-memo-retry-load-btn="true"]')!)
    await screen.findByText('B 的恢复短句')
    expect(
      container.querySelector<HTMLInputElement>('[data-memo-add-input="true"]')!.disabled
    ).toBe(false)
  })

  it('reconciles concurrent multi-view writes and keeps in-flight notes across frozen { storageKey, memo } broadcasts (B2/B9)', async () => {
    const initialNote = { id: 'n-0', text: '初始基线短句', createdAt: 100, updatedAt: 100 }
    let serverMemo: ChatMarginMemoRecord = {
      schemaVersion: 1,
      storageKey: 'local:shared-s',
      executionHostId: 'local',
      sessionId: 'shared-s',
      brief: null,
      notes: [initialNote],
      updatedAt: 100
    }
    let clock = 200
    const pendingSaves: {
      notes: ChatMarginMemoRecord['notes']
      deferred: ReturnType<typeof createDeferred<ChatMarginSaveMemoResult>>
    }[] = []

    const { emitMemoUpdated } = installMockBridge({
      getMemo: vi.fn(async () => ({ memo: serverMemo, preClearMemo: null })),
      saveMemo: vi.fn((req) => {
        const deferred = createDeferred<ChatMarginSaveMemoResult>()
        pendingSaves.push({ notes: req.notes ?? [], deferred })
        return deferred.promise
      })
    })

    const view1 = render(<MemoHarness sessionId="shared-s" />)
    const view2 = render(<MemoHarness sessionId="shared-s" />)
    await waitFor(() => {
      expect(view1.container.textContent).toContain('初始基线短句')
      expect(view2.container.textContent).toContain('初始基线短句')
    })

    // View 1 and View 2 concurrently add different notes before either broadcast arrives.
    const input1 = view1.container.querySelector<HTMLInputElement>('[data-memo-add-input="true"]')!
    const input2 = view2.container.querySelector<HTMLInputElement>('[data-memo-add-input="true"]')!
    fireEvent.change(input1, { target: { value: '窗口一短句' } })
    fireEvent.submit(input1.closest('form')!)
    fireEvent.change(input2, { target: { value: '窗口二短句' } })
    fireEvent.submit(input2.closest('form')!)

    await waitFor(() => {
      expect(pendingSaves).toHaveLength(2)
    })

    // Stale AI broadcast with frozen `{ storageKey, memo }` contract arrives while saves are in flight.
    act(() => {
      emitMemoUpdated({
        storageKey: 'local:shared-s',
        memo: {
          ...serverMemo,
          brief: {
            text: 'AI 并发写入的简介',
            generatedAt: 150,
            agentId: 'antigravity',
            model: 'flash',
            sourceMessageCount: 3
          },
          notes: [initialNote],
          updatedAt: 150
        }
      })
    })
    // In-flight local notes must NOT be reverted by the stale AI notes snapshot.
    expect(view1.container.textContent).toContain('窗口一短句')
    expect(view2.container.textContent).toContain('窗口二短句')
    expect(view1.container.textContent).toContain('AI 并发写入的简介')

    // Commit View 1 save -> broadcasts [n0, n1], then View 2 save -> broadcasts [n0, n2] (overwriting n1).
    const commitNextSave = async () => {
      const next = pendingSaves.shift()
      if (!next) {
        return
      }
      clock += 10
      serverMemo = {
        ...serverMemo,
        notes: next.notes,
        updatedAt: clock
      }
      await act(async () => {
        next.deferred.resolve({ memo: serverMemo })
        emitMemoUpdated({ storageKey: 'local:shared-s', memo: serverMemo })
        await next.deferred.promise
      })
    }

    await commitNextSave()
    await commitNextSave()
    // Drain reconciliation save automatically enqueued to preserve both concurrent additions.
    await waitFor(() => {
      expect(pendingSaves.length).toBeGreaterThanOrEqual(1)
    })
    while (pendingSaves.length > 0) {
      await commitNextSave()
    }

    await waitFor(() => {
      expect(serverMemo.notes.map((n) => n.text)).toContain('初始基线短句')
      expect(serverMemo.notes.map((n) => n.text)).toContain('窗口一短句')
      expect(serverMemo.notes.map((n) => n.text)).toContain('窗口二短句')
      expect(view1.container.textContent).toContain('窗口二短句')
      expect(view2.container.textContent).toContain('窗口一短句')
    })

    // Opposite path: a genuine non-conflicting remote delete from another view still removes the note.
    const remainingWithoutOne = serverMemo.notes.filter((n) => n.text !== '窗口一短句')
    clock += 10
    serverMemo = { ...serverMemo, notes: remainingWithoutOne, updatedAt: clock }
    act(() => {
      emitMemoUpdated({ storageKey: 'local:shared-s', memo: serverMemo })
    })
    await waitFor(() => {
      expect(view1.container.textContent).not.toContain('窗口一短句')
      expect(view1.container.textContent).toContain('窗口二短句')
    })
  })

  it('retains draft input, inline edit, and carry-over button when saveMemo rejects (B3)', async () => {
    const preClearMemo: ChatMarginMemoRecord = {
      schemaVersion: 1,
      storageKey: 'local:pre-s',
      executionHostId: 'local',
      sessionId: 'pre-s',
      brief: null,
      notes: [{ id: 'old-n', text: '旧段关键结论', createdAt: 50, updatedAt: 50 }],
      updatedAt: 50
    }
    const existingMemo: ChatMarginMemoRecord = {
      schemaVersion: 1,
      storageKey: 'local:save-fail',
      executionHostId: 'local',
      sessionId: 'save-fail',
      brief: null,
      notes: [{ id: 'n-keep', text: '原短句内容', createdAt: 100, updatedAt: 100 }],
      updatedAt: 100
    }

    installMockBridge({
      getMemo: vi.fn().mockResolvedValue({ memo: existingMemo, preClearMemo }),
      saveMemo: vi.fn().mockRejectedValue(new Error('SQLITE_FULL'))
    })

    const { container } = render(<MemoHarness sessionId="save-fail" clearedFromSessionId="pre-s" />)
    await screen.findByText('原短句内容')

    // Failed add retains draft value and rolls back optimistic list entry.
    const addInput = container.querySelector<HTMLInputElement>('[data-memo-add-input="true"]')!
    fireEvent.change(addInput, { target: { value: '磁盘满时未保存的新短句' } })
    fireEvent.submit(addInput.closest('form')!)
    await waitFor(() => {
      expect(container.querySelector('[data-memo-save-error="true"]')).not.toBeNull()
    })
    expect(addInput.value).toBe('磁盘满时未保存的新短句')
    expect(screen.queryByText('磁盘满时未保存的新短句')).toBeNull()

    // Failed inline edit keeps the editor open with user's draft text.
    fireEvent.click(screen.getByText('原短句内容'))
    const editor = container.querySelector<HTMLTextAreaElement>('textarea.orca-cm-plain-editor')!
    fireEvent.change(editor, { target: { value: '编辑失败保留草稿' } })
    fireEvent.keyDown(editor, { key: 'Enter' })
    await waitFor(() => {
      const stillOpen = container.querySelector<HTMLTextAreaElement>(
        'textarea.orca-cm-plain-editor'
      )
      expect(stillOpen).not.toBeNull()
      expect(stillOpen?.value).toBe('编辑失败保留草稿')
    })

    // Failed carry-over does NOT flip to 已延续 and stays enabled for retry.
    const carryBtn = container.querySelector<HTMLButtonElement>(
      '[data-memo-preclear-carry-btn="true"]'
    )!
    fireEvent.click(carryBtn)
    await waitFor(() => {
      expect(carryBtn.disabled).toBe(false)
      expect(carryBtn.textContent).toBe('延续短句')
    })
    expect(screen.queryByText('旧段关键结论')).toBeNull()
  })

  it('resets brief, loads pre-/clear snapshot, and drops stale pre-clear AI responses on in-place /clear (B8)', async () => {
    const preClearRecord: ChatMarginMemoRecord = {
      schemaVersion: 1,
      storageKey: 'local:same-session',
      executionHostId: 'local',
      sessionId: 'same-session',
      brief: {
        text: '清空前的旧简介',
        generatedAt: 100,
        agentId: 'antigravity',
        model: 'flash',
        sourceMessageCount: 6
      },
      notes: [{ id: 'pre-1', text: '清空前的旧短句', createdAt: 100, updatedAt: 100 }],
      updatedAt: 100
    }
    let cleared = false
    const staleBriefDeferred = createDeferred<ChatMarginGenerateBriefResult>()

    const { bridge } = installMockBridge({
      getMemo: vi.fn(async () =>
        cleared
          ? {
              memo: {
                ...preClearRecord,
                brief: null,
                notes: [],
                updatedAt: 200
              },
              preClearMemo: preClearRecord,
              clearedInSession: true
            }
          : { memo: preClearRecord, preClearMemo: null, clearedInSession: false }
      ),
      generateBrief: vi.fn(() => staleBriefDeferred.promise)
    })

    const { container, rerender } = render(<MemoHarness sessionId="same-session" clearCount={0} />)
    await screen.findByText('清空前的旧简介')

    // Start an AI brief request before /clear.
    fireEvent.click(container.querySelector('[data-memo-ai-brief-btn="true"]')!)
    expect(bridge.generateBrief).toHaveBeenCalledTimes(1)

    // In-place /clear increments clearCount while keeping the same sessionId.
    cleared = true
    rerender(<MemoHarness sessionId="same-session" clearCount={1} />)

    await waitFor(() => {
      expect(bridge.getMemo).toHaveBeenCalledTimes(2)
      expect(container.querySelector('[data-memo-preclear-strip="true"]')).not.toBeNull()
    })
    expect(screen.queryByText('清空前的旧简介')).toBeNull()
    expect(container.querySelector('[data-memo-brief-prose="true"]')?.textContent).toBe(
      copy.memoBriefEmpty
    )

    // Late resolution of the pre-clear AI request MUST be discarded.
    await act(async () => {
      staleBriefDeferred.resolve({
        ok: true,
        brief: {
          text: '来自清空前的陈旧简介',
          generatedAt: 150,
          agentId: 'antigravity',
          model: 'flash',
          sourceMessageCount: 6
        },
        memo: preClearRecord
      })
      await staleBriefDeferred.promise
    })
    expect(screen.queryByText('来自清空前的陈旧简介')).toBeNull()
    expect(container.querySelector('[data-memo-brief-prose="true"]')?.textContent).toBe(
      copy.memoBriefEmpty
    )
  })

  it('proactively loads models for keyboard discovery, resolves persisted model on first click, and never auto-generates on selection (B15)', async () => {
    const modelOptions: ChatMarginBriefModelOption[] = [
      {
        id: 'opt-flash',
        agentId: 'antigravity',
        model: 'flash',
        label: 'Flash',
        isDefault: true,
        leavesCliHistory: false
      },
      {
        id: 'opt-haiku',
        agentId: 'claude',
        model: 'haiku',
        label: 'Claude Haiku',
        isDefault: false,
        leavesCliHistory: true
      }
    ]
    const deferredModels = createDeferred<ChatMarginBriefModelOption[]>()
    setChatMarginPreferredBriefModelId('opt-haiku')

    const { bridge } = installMockBridge({
      listBriefModels: vi.fn(() => deferredModels.promise),
      generateBrief: vi.fn().mockResolvedValue({
        ok: true,
        brief: {
          text: '使用已记忆模型生成的简介',
          generatedAt: 300,
          agentId: 'claude',
          model: 'haiku',
          sourceMessageCount: 4
        },
        memo: {
          schemaVersion: 1,
          storageKey: 'local:kb-model',
          executionHostId: 'local',
          sessionId: 'kb-model',
          brief: null,
          notes: [],
          updatedAt: 300
        }
      })
    })

    const { container } = render(<MemoHarness sessionId="kb-model" />)
    // Proactively requested on mount without any mouseEnter hover.
    expect(bridge.listBriefModels).toHaveBeenCalledTimes(1)

    // Click AI Brief BEFORE model list resolves: hook awaits in-flight list and resolves persisted model!
    fireEvent.click(container.querySelector('[data-memo-ai-brief-btn="true"]')!)
    await act(async () => {
      deferredModels.resolve(modelOptions)
      await deferredModels.promise
    })
    await waitFor(() => {
      expect(bridge.generateBrief).toHaveBeenCalledTimes(1)
    })
    expect(bridge.generateBrief).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: 'claude', model: 'haiku' })
    )

    // Picker button is visible to keyboard users without hovering.
    const pickerBtn = container.querySelector<HTMLButtonElement>(
      '[data-memo-model-picker-btn="true"]'
    )!
    expect(pickerBtn).not.toBeNull()
    fireEvent.click(pickerBtn)

    // Selecting a model option updates preference ONLY and must NOT auto-trigger generateBrief.
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Flash' }))
    expect(readChatMarginsPrefs().preferredBriefModelId).toBe('opt-flash')
    expect(bridge.generateBrief).toHaveBeenCalledTimes(1)
  })

  it('auto-retreats even globally lifted memos on narrow/full viewports and keeps narrow overlay transient (B16)', async () => {
    setChatMarginMemoFloatingPosition({ left: 420, top: 120 })
    installMockBridge({})

    // width=full (`contentMaxWidthCss: 'none'`) must retreat to pill even when global memoLifted=true.
    const { container, rerender } = render(
      <MemoHarness sessionId="s-1" containerWidth={1600} contentMaxWidthCss="none" />
    )
    expect(container.querySelector('[data-session-memo-panel]')).toBeNull()
    const pill = container.querySelector<HTMLButtonElement>('[data-session-memo-trigger="true"]')!
    expect(pill).not.toBeNull()

    // Clicking the edge trigger opens a session-local transient sheet without overwriting global prefs.
    fireEvent.click(pill)
    expect(container.querySelector('[data-session-memo-panel="lifted"]')).not.toBeNull()
    expect(readChatMarginsPrefs().memoPosition).toEqual({ left: 420, top: 120 })

    // Switching sessions auto-closes the transient narrow overlay back to a trigger pill.
    rerender(<MemoHarness sessionId="s-2" containerWidth={1600} contentMaxWidthCss="none" />)
    expect(container.querySelector('[data-session-memo-panel]')).toBeNull()
    expect(container.querySelector('[data-session-memo-trigger="true"]')).not.toBeNull()

    // Narrow split pane (960px) also auto-retreats globally lifted memo.
    rerender(<MemoHarness sessionId="s-2" containerWidth={960} contentMaxWidthCss="46rem" />)
    expect(container.querySelector('[data-session-memo-panel]')).toBeNull()
    expect(container.querySelector('[data-session-memo-trigger="true"]')).not.toBeNull()
  })
})
