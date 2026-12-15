// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ChatMarginBriefModelOption,
  ChatMarginGenerateBriefResult,
  ChatMarginMemoRecord,
  ChatMarginSaveMemoResult,
  ChatMarginsBridgeApi,
  ChatMarginsMemoUpdatedEvent
} from './chat-margins-contracts'
import { resetFallbackChatMarginsStoreForTest } from './chat-margins-bridge'
import { resetMemoRuntimeCacheForTest } from './chat-margins-memo-state'
import { computeChatMarginLayout } from './chat-margins-geometry'
import { getChatMarginsCopy } from './chat-margins-i18n'
import {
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

describe('chat-margins-memo R2 regressions', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetChatMarginsPrefsForTest()
    resetFallbackChatMarginsStoreForTest()
    resetMemoRuntimeCacheForTest()
    Reflect.deleteProperty(window, 'api')
  })

  afterEach(() => {
    cleanup()
    Reflect.deleteProperty(window, 'api')
  })

  it('drops stale pre-clear memoUpdated broadcasts after in-place /clear until a post-clear brief arrives (B8)', async () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(10_000)
    try {
      const preClearRecord: ChatMarginMemoRecord = {
        schemaVersion: 1,
        storageKey: 'local:b8-broadcast',
        executionHostId: 'local',
        sessionId: 'b8-broadcast',
        brief: {
          text: '清空前旧简介',
          generatedAt: 5_000,
          agentId: 'antigravity',
          model: 'flash',
          sourceMessageCount: 5
        },
        notes: [{ id: 'old-n1', text: '清空前旧短句', createdAt: 5_000, updatedAt: 5_000 }],
        updatedAt: 5_000
      }
      let cleared = false
      const { emitMemoUpdated } = installMockBridge({
        getMemo: vi.fn(async () =>
          cleared
            ? {
                memo: {
                  ...preClearRecord,
                  brief: null,
                  notes: [],
                  updatedAt: 10_000
                },
                preClearMemo: preClearRecord,
                clearedInSession: true
              }
            : { memo: preClearRecord, preClearMemo: null, clearedInSession: false }
        )
      })

      const { container, rerender } = render(
        <MemoHarness sessionId="b8-broadcast" clearCount={0} />
      )
      await screen.findByText('清空前旧简介')

      // In-place /clear increments clearCount and records clearedAt = 10_000.
      cleared = true
      rerender(<MemoHarness sessionId="b8-broadcast" clearCount={1} />)
      await waitFor(() => {
        expect(container.querySelector('[data-memo-preclear-strip="true"]')).not.toBeNull()
      })
      expect(container.querySelector('[data-memo-brief-prose="true"]')?.textContent).toBe(
        copy.memoBriefEmpty
      )

      // Stale pre-clear broadcast with generatedAt (9_500) < clearedAt (10_000) MUST be dropped.
      act(() => {
        emitMemoUpdated({
          storageKey: 'local:b8-broadcast',
          memo: {
            ...preClearRecord,
            brief: {
              text: 'Old request finished after clear',
              generatedAt: 9_500,
              agentId: 'antigravity',
              model: 'flash',
              sourceMessageCount: 5
            },
            notes: [],
            updatedAt: 10_200
          }
        })
      })
      expect(screen.queryByText('Old request finished after clear')).toBeNull()
      expect(container.querySelector('[data-memo-brief-prose="true"]')?.textContent).toBe(
        copy.memoBriefEmpty
      )
      expect(container.querySelector('[data-memo-preclear-strip="true"]')).not.toBeNull()

      // Genuine post-clear broadcast with generatedAt (11_000) >= clearedAt (10_000) updates brief.
      act(() => {
        emitMemoUpdated({
          storageKey: 'local:b8-broadcast',
          memo: {
            ...preClearRecord,
            brief: {
              text: '新段生成的新简介',
              generatedAt: 11_000,
              agentId: 'antigravity',
              model: 'flash',
              sourceMessageCount: 2
            },
            notes: [],
            updatedAt: 11_000
          }
        })
      })
      await screen.findByText('新段生成的新简介')
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('drops entire stale pre-clear broadcast including legacy notes even with newer updatedAt', async () => {
    const briefBase = { agentId: 'a', model: null, sourceMessageCount: 5 }
    const preClearRecord: ChatMarginMemoRecord = {
      schemaVersion: 1,
      storageKey: 'local:b8-archived-note',
      executionHostId: 'local',
      sessionId: 'b8-archived-note',
      brief: { ...briefBase, text: 'pre-clear brief', generatedAt: 5_000 },
      notes: [],
      updatedAt: 5_000
    }
    let cleared = false
    const { bridge, emitMemoUpdated } = installMockBridge({
      getMemo: vi.fn(async () =>
        cleared
          ? {
              memo: { ...preClearRecord, brief: null, notes: [], updatedAt: 10_000 },
              preClearMemo: preClearRecord,
              clearedInSession: true
            }
          : { memo: preClearRecord, preClearMemo: null, clearedInSession: false }
      )
    })
    const { container, rerender } = render(<MemoHarness sessionId="b8-archived-note" />)
    await screen.findByText('pre-clear brief')
    cleared = true
    rerender(<MemoHarness sessionId="b8-archived-note" clearCount={1} />)
    await waitFor(() => {
      expect(container.querySelector('[data-memo-preclear-strip="true"]')).not.toBeNull()
    })
    const saveMock = vi.mocked(bridge.saveMemo)
    saveMock.mockClear()
    act(() => {
      emitMemoUpdated({
        storageKey: 'local:b8-archived-note',
        memo: {
          ...preClearRecord,
          brief: { ...briefBase, text: 'stale brief', generatedAt: 9_500 },
          notes: [{ id: 'a1', text: 'Archived note', createdAt: 5_000, updatedAt: 5_000 }],
          updatedAt: 10_200
        }
      })
    })
    expect(screen.queryByText('Archived note')).toBeNull()
    expect(screen.queryByText('stale brief')).toBeNull()
    expect(saveMock).not.toHaveBeenCalled()
    const input = container.querySelector<HTMLInputElement>('[data-memo-add-input="true"]')!
    fireEvent.change(input, { target: { value: 'fresh note' } })
    fireEvent.submit(input.closest('form')!)
    await screen.findByText('fresh note')
    const lastNotes = saveMock.mock.calls.at(-1)?.[0]?.notes ?? []
    expect(screen.queryByText('Archived note')).toBeNull()
    expect(lastNotes.map((n) => n.text)).toEqual(['fresh note'])
  })

  it('retries listBriefModels after transient IPC failure and aborts instead of falling back when preferred model is unresolved (B15)', async () => {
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
    setChatMarginPreferredBriefModelId('opt-haiku')

    let attempt = 0
    const { bridge } = installMockBridge({
      listBriefModels: vi.fn(async () => {
        attempt += 1
        if (attempt <= 2) {
          throw new Error('IPC_TEMP_ERROR')
        }
        return modelOptions
      }),
      generateBrief: vi.fn().mockResolvedValue({
        ok: true,
        brief: {
          text: '重试恢复后用 Haiku 生成',
          generatedAt: 500,
          agentId: 'claude',
          model: 'haiku',
          sourceMessageCount: 3
        },
        memo: {
          schemaVersion: 1,
          storageKey: 'local:b15-retry',
          executionHostId: 'local',
          sessionId: 'b15-retry',
          brief: null,
          notes: [],
          updatedAt: 500
        }
      })
    })

    const { container } = render(<MemoHarness sessionId="b15-retry" />)
    await waitFor(() => {
      expect(bridge.listBriefModels).toHaveBeenCalledTimes(1)
    })

    // Attempt #2 also fails on click: MUST show clear error and NEVER silently fall back to default model.
    fireEvent.click(container.querySelector('[data-memo-ai-brief-btn="true"]')!)
    await waitFor(() => {
      expect(bridge.listBriefModels).toHaveBeenCalledTimes(2)
      expect(container.querySelector('[data-memo-brief-error="true"]')?.textContent).toBe(
        copy.memoPreferredModelUnavailable
      )
    })
    expect(bridge.generateBrief).not.toHaveBeenCalled()
    expect(container.querySelector('[data-memo-model-picker-btn="true"]')).not.toBeNull()

    // Bridge recovers on attempt #3: clicking AI Brief retries, resolves persisted model, and sends it.
    fireEvent.click(container.querySelector('[data-memo-ai-brief-btn="true"]')!)
    await waitFor(() => {
      expect(bridge.listBriefModels).toHaveBeenCalledTimes(3)
      expect(bridge.generateBrief).toHaveBeenCalledTimes(1)
    })
    expect(bridge.generateBrief).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: 'claude', model: 'haiku' })
    )
    await screen.findByText('重试恢复后用 Haiku 生成')
  })

  it('clears narrow transient overlay after widening to docked so shrinking again retreats to edge pill (B16)', async () => {
    installMockBridge({})

    const { container, rerender } = render(
      <MemoHarness sessionId="b16-resize" containerWidth={600} containerHeight={700} />
    )
    const pill = container.querySelector<HTMLButtonElement>('[data-session-memo-trigger="true"]')!
    expect(pill).not.toBeNull()
    expect(container.querySelector('[data-session-memo-panel]')).toBeNull()

    fireEvent.click(pill)
    expect(container.querySelector('[data-session-memo-panel="lifted"]')).not.toBeNull()

    rerender(<MemoHarness sessionId="b16-resize" containerWidth={1440} containerHeight={700} />)
    expect(container.querySelector('[data-session-memo-panel="docked"]')).not.toBeNull()

    rerender(<MemoHarness sessionId="b16-resize" containerWidth={600} containerHeight={700} />)
    expect(container.querySelector('[data-session-memo-panel]')).toBeNull()
    expect(container.querySelector('[data-session-memo-trigger="true"]')).not.toBeNull()
  })

  it('preserves a second draft typed while the first note save is in flight and restores failed draft only when empty (B18)', async () => {
    const firstSave = createDeferred<ChatMarginSaveMemoResult>()
    const secondSave = createDeferred<ChatMarginSaveMemoResult>()
    let saveCall = 0

    installMockBridge({
      getMemo: vi.fn().mockResolvedValue({ memo: null, preClearMemo: null }),
      saveMemo: vi.fn(() => {
        saveCall += 1
        return saveCall === 1 ? firstSave.promise : secondSave.promise
      })
    })

    const { container } = render(<MemoHarness sessionId="b18-draft" />)
    await waitFor(() => {
      expect(
        container.querySelector<HTMLInputElement>('[data-memo-add-input="true"]')!.disabled
      ).toBe(false)
    })

    const input = container.querySelector<HTMLInputElement>('[data-memo-add-input="true"]')!
    fireEvent.change(input, { target: { value: 'first note' } })
    fireEvent.submit(input.closest('form')!)
    expect(input.value).toBe('')

    fireEvent.change(input, { target: { value: 'second unfinished draft' } })
    expect(input.value).toBe('second unfinished draft')

    await act(async () => {
      firstSave.resolve({
        memo: {
          schemaVersion: 1,
          storageKey: 'local:b18-draft',
          executionHostId: 'local',
          sessionId: 'b18-draft',
          brief: null,
          notes: [{ id: 'n-first', text: 'first note', createdAt: 100, updatedAt: 100 }],
          updatedAt: 100
        }
      })
      await firstSave.promise
    })
    expect(input.value).toBe('second unfinished draft')
    expect(screen.getByText('first note')).toBeDefined()

    // Submit the second note, then start typing a third while #2 fails: third draft survives!
    fireEvent.submit(input.closest('form')!)
    expect(input.value).toBe('')
    fireEvent.change(input, { target: { value: 'third active draft' } })
    await act(async () => {
      secondSave.reject(new Error('SQLITE_BUSY'))
      await secondSave.promise.catch(() => undefined)
    })
    expect(input.value).toBe('third active draft')
  })

  it('flips model picker menu rightward at left=8 and upward near bottom with scroll cap (B19)', async () => {
    const modelOptions: ChatMarginBriefModelOption[] = [
      {
        id: 'm1',
        agentId: 'antigravity',
        model: 'flash',
        label: 'Flash',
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
    installMockBridge({
      listBriefModels: vi.fn().mockResolvedValue(modelOptions)
    })

    setChatMarginMemoFloatingPosition({ left: 8, top: 60 })
    const { container, rerender } = render(
      <MemoHarness sessionId="b19-menu" containerWidth={1160} containerHeight={700} />
    )
    const pickerBtn = await waitFor(() => {
      const btn = container.querySelector<HTMLButtonElement>('[data-memo-model-picker-btn="true"]')
      expect(btn).not.toBeNull()
      return btn!
    })
    fireEvent.click(pickerBtn)
    const leftTopMenu = container.querySelector<HTMLElement>('[data-memo-model-menu="true"]')!
    expect(leftTopMenu.dataset.menuAlignX).toBe('left')
    expect(leftTopMenu.dataset.menuAlignY).toBe('down')
    expect(leftTopMenu.classList.contains('is-align-left')).toBe(true)
    expect(leftTopMenu.classList.contains('is-open-up')).toBe(false)

    act(() => {
      setChatMarginMemoFloatingPosition({ left: 8, top: 520 })
    })
    rerender(<MemoHarness sessionId="b19-menu" containerWidth={1160} containerHeight={700} />)
    const leftBottomMenu = container.querySelector<HTMLElement>('[data-memo-model-menu="true"]')!
    expect(leftBottomMenu.dataset.menuAlignX).toBe('left')
    expect(leftBottomMenu.dataset.menuAlignY).toBe('up')
    expect(leftBottomMenu.classList.contains('is-open-up')).toBe(true)
    expect(Number.parseInt(leftBottomMenu.style.maxHeight, 10)).toBeLessThanOrEqual(220)

    act(() => {
      resetChatMarginMemoDock()
    })
    rerender(<MemoHarness sessionId="b19-menu" containerWidth={1440} containerHeight={800} />)
    const dockedMenu = container.querySelector<HTMLElement>('[data-memo-model-menu="true"]')!
    expect(dockedMenu.dataset.menuAlignX).toBe('right')
    expect(dockedMenu.dataset.menuAlignY).toBe('down')

    const css = readFileSync(resolve(__dirname, 'chat-margins.css'), 'utf8')
    expect(css).toMatch(
      /\.orca-cm-model-menu\s*\{[^}]*max-height:\s*220px;[^}]*overflow-y:\s*auto;/
    )
    expect(css).toMatch(
      /\.orca-cm-model-menu\.is-align-left\s*\{[^}]*left:\s*0;[^}]*right:\s*auto;/
    )
    expect(css).toMatch(
      /\.orca-cm-model-menu\.is-open-up\s*\{[^}]*top:\s*auto;[^}]*bottom:\s*calc\(100%\s*\+\s*6px\);/
    )
  })

  it('never resurrects a locally deleted note across queued delete+edit and stale broadcasts (B2)', async () => {
    const noteA = { id: 'n-a', text: '短句 A', createdAt: 100, updatedAt: 100 }
    const noteB = { id: 'n-b', text: '短句 B', createdAt: 101, updatedAt: 101 }
    let serverMemo: ChatMarginMemoRecord = {
      schemaVersion: 1,
      storageKey: 'local:b2-same-win',
      executionHostId: 'local',
      sessionId: 'b2-same-win',
      brief: null,
      notes: [noteA, noteB],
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

    const { container } = render(<MemoHarness sessionId="b2-same-win" />)
    await screen.findByText('短句 A')
    await screen.findByText('短句 B')

    const deleteBtns = screen.getAllByRole('button', { name: '删除这条备忘' })
    fireEvent.click(deleteBtns[0]!)
    fireEvent.click(screen.getByText('短句 B'))
    const editor = container.querySelector<HTMLTextAreaElement>('textarea.orca-cm-plain-editor')!
    fireEvent.change(editor, { target: { value: '短句 B 已编辑' } })
    fireEvent.keyDown(editor, { key: 'Enter' })

    act(() => {
      emitMemoUpdated({
        storageKey: 'local:b2-same-win',
        memo: { ...serverMemo, notes: [noteA, noteB], updatedAt: 150 }
      })
    })
    expect(screen.queryByText('短句 A')).toBeNull()
    expect(screen.getByText('短句 B 已编辑')).toBeDefined()

    const flushNextSave = async () => {
      const next = pendingSaves.shift()
      if (!next) {
        return
      }
      clock += 10
      serverMemo = { ...serverMemo, notes: next.notes, updatedAt: clock }
      await act(async () => {
        next.deferred.resolve({ memo: serverMemo })
        emitMemoUpdated({ storageKey: 'local:b2-same-win', memo: serverMemo })
        await next.deferred.promise
      })
    }

    await waitFor(() => expect(pendingSaves.length).toBeGreaterThanOrEqual(1))
    while (pendingSaves.length > 0) {
      await flushNextSave()
    }
    expect(serverMemo.notes.map((n) => n.text)).toEqual(['短句 B 已编辑'])

    const editedB = serverMemo.notes[0]!
    act(() => {
      emitMemoUpdated({
        storageKey: 'local:b2-same-win',
        memo: {
          ...serverMemo,
          notes: [noteA, editedB],
          updatedAt: clock + 50
        }
      })
    })
    while (pendingSaves.length > 0) {
      await flushNextSave()
    }
    expect(screen.queryByText('短句 A')).toBeNull()
    expect(screen.getByText('短句 B 已编辑')).toBeDefined()
    expect(serverMemo.notes.map((n) => n.text)).toEqual(['短句 B 已编辑'])
  })

  it('keeps clearedAt boundary across tab unmount/remount and cold clearedInSession hydration so late pre-clear broadcasts never hide pre-clear strip (B8)', async () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(10_000)
    try {
      const preClearRecord: ChatMarginMemoRecord = {
        schemaVersion: 1,
        storageKey: 'local:b8-remount',
        executionHostId: 'local',
        sessionId: 'b8-remount',
        brief: {
          text: '清空前旧简介',
          generatedAt: 5_000,
          agentId: 'antigravity',
          model: 'flash',
          sourceMessageCount: 5
        },
        notes: [{ id: 'old-n1', text: '清空前旧短句', createdAt: 5_000, updatedAt: 5_000 }],
        updatedAt: 5_000
      }
      let cleared = false
      const staleGenerateDeferred = createDeferred<ChatMarginGenerateBriefResult>()
      const { emitMemoUpdated } = installMockBridge({
        getMemo: vi.fn(async () =>
          cleared
            ? {
                memo: {
                  ...preClearRecord,
                  brief: null,
                  notes: [],
                  updatedAt: 10_000
                },
                preClearMemo: preClearRecord,
                clearedInSession: true
              }
            : { memo: preClearRecord, preClearMemo: null, clearedInSession: false }
        ),
        generateBrief: vi.fn(() => staleGenerateDeferred.promise)
      })

      const first = render(<MemoHarness sessionId="b8-remount" clearCount={0} />)
      await screen.findByText('清空前旧简介')

      // Start an AI brief before /clear and perform in-place /clear while mounted.
      fireEvent.click(first.container.querySelector('[data-memo-ai-brief-btn="true"]')!)
      cleared = true
      first.rerender(<MemoHarness sessionId="b8-remount" clearCount={1} />)
      await waitFor(() => {
        expect(first.container.querySelector('[data-memo-preclear-strip="true"]')).not.toBeNull()
      })

      // Switch tab away (unmount) and back (remount) while the pre-clear brief is still pending.
      first.unmount()
      const remounted = render(<MemoHarness sessionId="b8-remount" clearCount={1} />)
      await waitFor(() => {
        expect(
          remounted.container.querySelector('[data-memo-preclear-strip="true"]')
        ).not.toBeNull()
      })

      // Late broadcast from pre-clear request (generatedAt 9_500 < clearedAt 10_000) MUST be dropped.
      act(() => {
        emitMemoUpdated({
          storageKey: 'local:b8-remount',
          memo: {
            ...preClearRecord,
            brief: {
              text: 'Late prep for old context',
              generatedAt: 9_500,
              agentId: 'antigravity',
              model: 'flash',
              sourceMessageCount: 5
            },
            notes: [],
            updatedAt: 10_200
          }
        })
      })
      await act(async () => {
        staleGenerateDeferred.resolve({
          ok: true,
          brief: {
            text: 'Late prep for old context',
            generatedAt: 9_500,
            agentId: 'antigravity',
            model: 'flash',
            sourceMessageCount: 5
          },
          memo: preClearRecord
        })
        await staleGenerateDeferred.promise
      })
      expect(screen.queryByText('Late prep for old context')).toBeNull()
      expect(remounted.container.querySelector('[data-memo-brief-prose="true"]')?.textContent).toBe(
        copy.memoBriefEmpty
      )
      expect(remounted.container.querySelector('[data-memo-preclear-strip="true"]')).not.toBeNull()

      // Opposite path: post-clear brief (generatedAt 10_500 >= 10_000) is accepted normally.
      act(() => {
        emitMemoUpdated({
          storageKey: 'local:b8-remount',
          memo: {
            ...preClearRecord,
            brief: {
              text: '重挂载后新段简介',
              generatedAt: 10_500,
              agentId: 'antigravity',
              model: 'flash',
              sourceMessageCount: 2
            },
            notes: [],
            updatedAt: 10_500
          }
        })
      })
      await screen.findByText('重挂载后新段简介')

      // Cold mount with clearedInSession=true establishes floor from preClearMemo.brief.generatedAt + 1.
      remounted.unmount()
      resetMemoRuntimeCacheForTest()
      const cold = render(<MemoHarness sessionId="b8-remount" clearCount={1} />)
      await waitFor(() => {
        expect(cold.container.querySelector('[data-memo-preclear-strip="true"]')).not.toBeNull()
      })
      act(() => {
        emitMemoUpdated({
          storageKey: 'local:b8-remount',
          memo: {
            ...preClearRecord,
            brief: preClearRecord.brief,
            notes: [],
            updatedAt: 10_300
          }
        })
      })
      expect(screen.queryByText('清空前旧简介')).toBeNull()
      expect(cold.container.querySelector('[data-memo-preclear-strip="true"]')).not.toBeNull()
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('ignores stale out-of-order broadcasts after tab unmount/remount without resurrecting deleted notes or calling saveMemo (B2)', async () => {
    const noteA = { id: 'n-a', text: '短句 A', createdAt: 100, updatedAt: 100 }
    const noteB = { id: 'n-b', text: '短句 B', createdAt: 101, updatedAt: 101 }
    const noteC = { id: 'n-c', text: '远端新增短句 C', createdAt: 400, updatedAt: 400 }
    let serverMemo: ChatMarginMemoRecord = {
      schemaVersion: 1,
      storageKey: 'local:b2-remount',
      executionHostId: 'local',
      sessionId: 'b2-remount',
      brief: null,
      notes: [noteA, noteB],
      updatedAt: 100
    }
    let clock = 300
    const { bridge, emitMemoUpdated } = installMockBridge({
      getMemo: vi.fn(async () => ({ memo: serverMemo, preClearMemo: null })),
      saveMemo: vi.fn(async (req) => {
        clock += 1
        serverMemo = { ...serverMemo, notes: req.notes ?? [], updatedAt: clock }
        return { memo: serverMemo }
      })
    })

    const first = render(<MemoHarness sessionId="b2-remount" />)
    await screen.findByText('短句 A')
    await screen.findByText('短句 B')

    fireEvent.click(screen.getAllByRole('button', { name: '删除这条备忘' })[0]!)
    fireEvent.click(screen.getByText('短句 B'))
    const editor = first.container.querySelector<HTMLTextAreaElement>(
      'textarea.orca-cm-plain-editor'
    )!
    fireEvent.change(editor, { target: { value: '短句 B 已编辑' } })
    fireEvent.keyDown(editor, { key: 'Enter' })

    await waitFor(() => {
      expect(serverMemo.updatedAt).toBe(302)
      expect(serverMemo.notes.map((n) => n.text)).toEqual(['短句 B 已编辑'])
    })

    // Unmount and remount (also clearing runtime cache to verify updatedAt < lastCommitUpdatedAt alone holds).
    first.unmount()
    resetMemoRuntimeCacheForTest()
    const savesBeforeRemount = vi.mocked(bridge.saveMemo).mock.calls.length

    render(<MemoHarness sessionId="b2-remount" />)
    await screen.findByText('短句 B 已编辑')

    // Deliver stale broadcast [A, B] with updatedAt=150 < hydrated 302.
    act(() => {
      emitMemoUpdated({
        storageKey: 'local:b2-remount',
        memo: { ...serverMemo, notes: [noteA, noteB], updatedAt: 150 }
      })
    })
    expect(screen.queryByText('短句 A')).toBeNull()
    expect(screen.getByText('短句 B 已编辑')).toBeDefined()
    expect(vi.mocked(bridge.saveMemo).mock.calls.length).toBe(savesBeforeRemount)
    expect(serverMemo.notes.map((n) => n.text)).toEqual(['短句 B 已编辑'])

    // Opposite path: newer broadcast (updatedAt=400 > 302) applies cleanly.
    const editedB = serverMemo.notes[0]!
    act(() => {
      emitMemoUpdated({
        storageKey: 'local:b2-remount',
        memo: { ...serverMemo, notes: [editedB, noteC], updatedAt: 400 }
      })
    })
    await screen.findByText('远端新增短句 C')
    expect(screen.queryByText('短句 A')).toBeNull()
    expect(vi.mocked(bridge.saveMemo).mock.calls.length).toBe(savesBeforeRemount)
  })
})
