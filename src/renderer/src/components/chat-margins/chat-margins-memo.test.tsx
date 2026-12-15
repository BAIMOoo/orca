// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ChatMarginMemoRecord,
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
  containerWidth = 1440
}: {
  sessionId: string
  clearedFromSessionId?: string | null
  containerWidth?: number
}) {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const prefs = useChatMarginsPrefs()
  const geometry = computeChatMarginLayout({
    containerWidth,
    containerHeight: 800,
    contentMaxWidthCss: '46rem'
  })
  const memo = useChatMarginMemo({
    executionHostId: 'local',
    sessionId,
    clearedFromSessionId,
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
          node.getBoundingClientRect = () => makeRect(0, 0, containerWidth, 800)
        }
      }}
      style={{ position: 'relative', width: containerWidth, height: 800 }}
    >
      <SessionMemoPanel
        rootRef={rootRef}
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
        generating={memo.generating}
        errorMessage={memo.errorMessage}
        models={memo.models}
        copy={copy}
        onLoadModels={memo.loadModels}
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

function installMockBridge(overrides: Partial<ChatMarginsBridgeApi>) {
  const listeners = new Set<(event: ChatMarginsMemoUpdatedEvent) => void>()
  const bridge: ChatMarginsBridgeApi = {
    getMemo: vi.fn().mockResolvedValue({ memo: null, preClearMemo: null }),
    saveMemo: vi.fn().mockImplementation(async (req) => ({
      memo: {
        schemaVersion: 1,
        storageKey: `${req.executionHostId}:${req.sessionId}`,
        executionHostId: req.executionHostId,
        sessionId: req.sessionId,
        brief: req.brief ?? null,
        notes: req.notes ?? [],
        updatedAt: Date.now()
      }
    })),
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
  return bridge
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

    const bridge = installMockBridge({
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
})
