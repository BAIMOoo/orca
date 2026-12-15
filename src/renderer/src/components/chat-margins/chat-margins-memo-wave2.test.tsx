// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ChatMarginBriefModelOption,
  ChatMarginMemoRecord,
  ChatMarginsBridgeApi
} from './chat-margins-contracts'
import { resetFallbackChatMarginsStoreForTest } from './chat-margins-bridge'
import { computeChatMarginLayout } from './chat-margins-geometry'
import { getChatMarginsCopy } from './chat-margins-i18n'
import { resetMemoRuntimeCacheForTest } from './chat-margins-memo-state'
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
  executionHostId = 'local',
  sessionId,
  clearCount = 0,
  containerWidth = 1440,
  containerHeight = 800,
  contentMaxWidthCss = '46rem'
}: {
  executionHostId?: string
  sessionId: string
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
    executionHostId,
    sessionId,
    clearedFromSessionId: null,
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
        sessionKey={`${executionHostId}:${sessionId}`}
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

function installMockBridge(overrides: Partial<ChatMarginsBridgeApi>) {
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
    onMemoUpdated: vi.fn(() => () => undefined),
    ...overrides
  }
  Reflect.set(window, 'api', { chatMargins: bridge })
  return { bridge }
}

describe('chat-margins-memo Wave 2 regressions (B1/B2/B3)', () => {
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

  it('keeps paired remote /clear isolated with preClearMemo intact across remount and simulated desktop restart (Wave2 B1)', async () => {
    const executionHostId = 'runtime:paired-host'
    const sessionId = 'remote-clear-persist'
    const preClearRecord: ChatMarginMemoRecord = {
      schemaVersion: 1,
      storageKey: `${executionHostId}:${sessionId}`,
      executionHostId,
      sessionId,
      brief: {
        text: '配对主机清空前旧简介',
        generatedAt: 5_000,
        agentId: 'codex',
        model: 'gpt-5.4-mini',
        sourceMessageCount: 5
      },
      notes: [{ id: 'rn-keep', text: '配对主机保留短句', createdAt: 5_000, updatedAt: 5_000 }],
      updatedAt: 5_000
    }
    let remoteCleared = false
    installMockBridge({
      getMemo: vi.fn(async () =>
        remoteCleared
          ? {
              memo: { ...preClearRecord, brief: null, updatedAt: 10_000 },
              preClearMemo: preClearRecord,
              clearedInSession: true
            }
          : { memo: preClearRecord, preClearMemo: null, clearedInSession: false }
      )
    })

    const first = render(
      <MemoHarness executionHostId={executionHostId} sessionId={sessionId} clearCount={0} />
    )
    await screen.findByText('配对主机清空前旧简介')
    expect(screen.getByText('配对主机保留短句')).toBeDefined()

    // Live in-place /clear on paired remote host.
    remoteCleared = true
    first.rerender(
      <MemoHarness executionHostId={executionHostId} sessionId={sessionId} clearCount={1} />
    )
    await waitFor(() => {
      expect(first.container.querySelector('[data-memo-preclear-strip="true"]')).not.toBeNull()
    })
    expect(screen.queryByText('配对主机清空前旧简介')).toBeNull()
    expect(screen.getByText('配对主机保留短句')).toBeDefined()

    // Switch tab away and back (remount starts with clearCount=0).
    first.unmount()
    const remounted = render(
      <MemoHarness executionHostId={executionHostId} sessionId={sessionId} clearCount={0} />
    )
    await waitFor(() => {
      expect(remounted.container.querySelector('[data-memo-preclear-strip="true"]')).not.toBeNull()
    })
    expect(remounted.container.querySelector('[data-memo-brief-prose="true"]')?.textContent).toBe(
      copy.memoBriefEmpty
    )
    expect(screen.getByText('配对主机保留短句')).toBeDefined()

    // Simulate desktop restart (clear in-memory runtime cache + remount with clearCount=0).
    remounted.unmount()
    resetMemoRuntimeCacheForTest()
    const restarted = render(
      <MemoHarness executionHostId={executionHostId} sessionId={sessionId} clearCount={0} />
    )
    await waitFor(() => {
      expect(restarted.container.querySelector('[data-memo-preclear-strip="true"]')).not.toBeNull()
    })
    expect(restarted.container.querySelector('[data-memo-brief-prose="true"]')?.textContent).toBe(
      copy.memoBriefEmpty
    )
    expect(screen.queryByText('配对主机清空前旧简介')).toBeNull()
    expect(screen.getByText('配对主机保留短句')).toBeDefined()
  })

  it('shows model picker when only a single history-leaving Antigravity model is installed, never auto-generates on selection, and sends explicit model on manual click (Wave2 B2)', async () => {
    const singleAntigravity: ChatMarginBriefModelOption[] = [
      {
        id: 'antigravity:default',
        agentId: 'antigravity',
        model: 'default',
        label: 'Antigravity · Default',
        isDefault: false,
        leavesCliHistory: true
      }
    ]
    const { bridge } = installMockBridge({
      listBriefModels: vi.fn().mockResolvedValue(singleAntigravity),
      generateBrief: vi.fn().mockResolvedValue({
        ok: true,
        brief: {
          text: '使用 Antigravity 显式生成的简介',
          generatedAt: 900,
          agentId: 'antigravity',
          model: 'default',
          sourceMessageCount: 4
        },
        memo: {
          schemaVersion: 1,
          storageKey: 'local:single-agy',
          executionHostId: 'local',
          sessionId: 'single-agy',
          brief: null,
          notes: [],
          updatedAt: 900
        }
      })
    })

    const { container, unmount } = render(<MemoHarness sessionId="single-agy" />)
    const pickerBtn = await waitFor(() => {
      const btn = container.querySelector<HTMLButtonElement>('[data-memo-model-picker-btn="true"]')
      expect(btn).not.toBeNull()
      return btn!
    })

    // Open menu: auto/default return entry and opt-in Antigravity entry with CLI-history warning are both visible.
    fireEvent.click(pickerBtn)
    const menu = container.querySelector<HTMLElement>('[data-memo-model-menu="true"]')!
    expect(menu).not.toBeNull()
    expect(menu.textContent).toContain(copy.memoModelDefault)
    expect(menu.textContent).toContain('Antigravity · Default')
    expect(menu.textContent).toContain(copy.memoModelLeavesHistory)

    // Selecting Antigravity saves preference ONLY and must NEVER auto-trigger generateBrief.
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Antigravity · Default/ }))
    expect(bridge.generateBrief).not.toHaveBeenCalled()

    // Manual click on AI Brief passes explicit antigravity agentId/model.
    fireEvent.click(container.querySelector('[data-memo-ai-brief-btn="true"]')!)
    await waitFor(() => {
      expect(bridge.generateBrief).toHaveBeenCalledTimes(1)
    })
    expect(bridge.generateBrief).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: 'antigravity', model: 'default' })
    )
    await screen.findByText('使用 Antigravity 显式生成的简介')

    // User can reopen menu and switch back to Auto (null preference) without triggering generation.
    fireEvent.click(
      container.querySelector<HTMLButtonElement>('[data-memo-model-picker-btn="true"]')!
    )
    fireEvent.click(screen.getByRole('menuitemradio', { name: copy.memoModelDefault }))
    expect(bridge.generateBrief).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[data-memo-model-picker-btn="true"]')).not.toBeNull()

    // Opposite path: a single non-history-leaving default model does not render the picker button.
    unmount()
    installMockBridge({
      listBriefModels: vi.fn().mockResolvedValue([
        {
          id: 'codex:gpt-5.4-mini',
          agentId: 'codex',
          model: 'gpt-5.4-mini',
          label: 'Codex · GPT-5.4 Mini',
          isDefault: true,
          leavesCliHistory: false
        }
      ])
    })
    const singleClean = render(<MemoHarness sessionId="single-clean" />)
    await waitFor(() => {
      expect(singleClean.container.querySelector('[data-memo-ai-brief-btn="true"]')).not.toBeNull()
    })
    expect(singleClean.container.querySelector('[data-memo-model-picker-btn="true"]')).toBeNull()
  })

  it('places narrow retreat memo trigger pill in header band at 850x760 and width=full so transcript text is never covered (Wave2 B3)', () => {
    installMockBridge({})

    const narrow850 = render(
      <MemoHarness sessionId="b3-850" containerWidth={836} containerHeight={760} />
    )
    const pill850 = narrow850.container.querySelector<HTMLButtonElement>(
      '[data-session-memo-trigger="true"]'
    )!
    expect(pill850).not.toBeNull()
    expect(pill850.dataset.pillPlacement).toBe('header')
    expect(pill850.classList.contains('is-header')).toBe(true)
    expect(pill850.style.top).toBe('6px')
    expect(Number.parseInt(pill850.style.right, 10)).toBeGreaterThanOrEqual(96)
    narrow850.unmount()

    const fullWidth = render(
      <MemoHarness
        sessionId="b3-full"
        containerWidth={1440}
        containerHeight={900}
        contentMaxWidthCss="none"
      />
    )
    const pillFull = fullWidth.container.querySelector<HTMLButtonElement>(
      '[data-session-memo-trigger="true"]'
    )!
    expect(pillFull).not.toBeNull()
    expect(pillFull.dataset.pillPlacement).toBe('header')
    expect(pillFull.style.top).toBe('6px')
  })
})
