// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ChatMarginBriefModelOption,
  ChatMarginMemoRecord,
  ChatMarginSaveMemoResult,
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
  let updatedAt = 1_700_000_000_000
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
        updatedAt: ++updatedAt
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

function mockMemoResize(initialHeight: number) {
  let height = initialHeight
  const observers: { callback: () => void; targets: Set<Element> }[] = []
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private readonly entry: (typeof observers)[number]
      constructor(callback: () => void) {
        this.entry = { callback, targets: new Set() }
        observers.push(this.entry)
      }
      observe(target: Element) {
        this.entry.targets.add(target)
      }
      disconnect() {
        this.entry.targets.clear()
      }
    }
  )
  const original = HTMLElement.prototype.getBoundingClientRect
  const measure = vi.fn(() => makeRect(420, 404, 240, height))
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    return this.matches('[data-session-memo-panel]') ? measure() : original.call(this)
  })
  return {
    measure,
    resize(panel: HTMLElement, nextHeight: number) {
      height = nextHeight
      act(() => {
        for (const observer of observers) {
          if (observer.targets.has(panel)) {
            observer.callback()
          }
        }
      })
    },
    setHeight(nextHeight: number) {
      height = nextHeight
    }
  }
}

function finishCollapse(element: Element) {
  const event = new Event('transitionend', { bubbles: true })
  Object.defineProperty(event, 'propertyName', { value: 'grid-template-rows' })
  fireEvent(element, event)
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
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    Reflect.deleteProperty(window, 'api')
  })

  it('memo_collapse_pauses_resize_observer_and_preserves_floating_top', async () => {
    installMockBridge({})
    setChatMarginMemoFloatingPosition({ left: 420, top: 620 })
    const resize = mockMemoResize(280)
    const { container } = render(<MemoHarness sessionId="collapse-resize" containerHeight={700} />)
    const panel = container.querySelector<HTMLElement>('[data-session-memo-panel="lifted"]')!
    const body = panel.querySelector('.orca-cm-memo-collapse')!
    finishCollapse(body)
    await waitFor(() => expect(panel.style.top).toBe('404px'))
    expect(panel.style.maxHeight).toBe('280px')

    fireEvent.click(panel.querySelector('[data-memo-collapse-btn]')!)
    expect(body.getAttribute('data-fm-state')).toBe('exiting')
    const measurements = resize.measure.mock.calls.length
    resize.resize(panel, 220)
    expect(panel.style.top).toBe('404px')
    expect(panel.style.maxHeight).toBe('280px')
    resize.resize(panel, 160)
    expect(panel.style.top).toBe('404px')
    expect(resize.measure.mock.calls.length).toBe(measurements)

    resize.setHeight(36)
    await act(async () => finishCollapse(body))
    expect(panel.style.top).toBe('620px')
    expect(panel.querySelector('.orca-cm-memo-collapse')).toBeNull()
    expect(panel.classList.contains('is-collapsing')).toBe(false)
  })

  it('memo_settled_and_reduced_motion_updates_measured_height', async () => {
    const preClearMemo: ChatMarginMemoRecord = {
      schemaVersion: 1,
      storageKey: 'local:settled-resize',
      executionHostId: 'local',
      sessionId: 'settled-resize',
      brief: null,
      notes: [{ id: 'old-note', text: 'Previous note', createdAt: 100, updatedAt: 100 }],
      updatedAt: 100
    }
    installMockBridge({ getMemo: vi.fn().mockResolvedValue({ memo: null, preClearMemo }) })
    setChatMarginMemoFloatingPosition({ left: 420, top: 680 })
    const resize = mockMemoResize(280)
    const { container } = render(<MemoHarness sessionId="settled-resize" containerHeight={700} />)
    const panel = container.querySelector<HTMLElement>('[data-session-memo-panel="lifted"]')!
    const body = panel.querySelector('.orca-cm-memo-collapse')!
    const previewToggle = await screen.findByRole('button', { name: copy.memoPreClearToggleShow })
    const strip = previewToggle.closest('.orca-fm-collapse')!
    expect(resize.measure).not.toHaveBeenCalled()
    resize.resize(panel, 280)
    expect(resize.measure).not.toHaveBeenCalled()
    await act(async () => {
      finishCollapse(body)
      finishCollapse(strip)
    })
    expect(panel.style.top).toBe('404px')
    resize.resize(panel, 320)
    expect(panel.style.top).toBe('364px')

    fireEvent.click(previewToggle)
    const preview = strip.querySelector('.orca-fm-collapse')!
    expect(preview.getAttribute('data-fm-state')).toBe('entering')
    const measurements = resize.measure.mock.calls.length
    resize.resize(panel, 360)
    expect(panel.style.top).toBe('364px')
    expect(resize.measure.mock.calls.length).toBe(measurements)
    await act(async () => finishCollapse(preview))
    expect(panel.style.top).toBe('324px')
    resize.resize(panel, 340)
    expect(panel.style.top).toBe('344px')

    fireEvent.click(previewToggle)
    expect(preview.getAttribute('data-fm-state')).toBe('exiting')
    const closingMeasurements = resize.measure.mock.calls.length
    resize.resize(panel, 300)
    expect(panel.style.top).toBe('344px')
    expect(resize.measure.mock.calls.length).toBe(closingMeasurements)
    resize.setHeight(280)
    await act(async () => finishCollapse(preview))
    expect(panel.style.top).toBe('404px')

    cleanup()
    const matchMedia = window.matchMedia.bind(window)
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
      const result = matchMedia(query)
      if (query === '(prefers-reduced-motion: reduce)') {
        Object.defineProperty(result, 'matches', { value: true })
      }
      return result
    })
    const reduced = render(<MemoHarness sessionId="reduced-resize" containerHeight={700} />)
    const reducedPanel = reduced.container.querySelector<HTMLElement>(
      '[data-session-memo-panel="lifted"]'
    )!
    expect(
      reducedPanel.querySelector('.orca-cm-memo-collapse')?.getAttribute('data-fm-state')
    ).toBe('open')
    expect(reducedPanel.style.top).toBe('404px')
    resize.setHeight(36)
    fireEvent.click(reducedPanel.querySelector('[data-memo-collapse-btn]')!)
    expect(reducedPanel.querySelector('.orca-cm-memo-collapse')).toBeNull()
    expect(reducedPanel.classList.contains('is-collapsing')).toBe(false)
    expect(reducedPanel.style.top).toBe('648px')
    resize.setHeight(280)
    fireEvent.click(reducedPanel.querySelector('[data-memo-collapse-btn]')!)
    expect(reducedPanel.style.top).toBe('404px')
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

  it('queues a second Enter edit submitted while the first slow save is in flight and preserves Enter+blur dedup and failed draft recovery (Wave2 R2 B6)', async () => {
    const createDeferred = <T,>() => {
      let resolve!: (value: T) => void
      let reject!: (reason?: unknown) => void
      const promise = new Promise<T>((res, rej) => {
        resolve = res
        reject = rej
      })
      return { promise, resolve, reject }
    }

    const storageKey = 'runtime:paired-host:b6-slow-edit'
    let serverMemo: ChatMarginMemoRecord = {
      schemaVersion: 1,
      storageKey,
      executionHostId: 'runtime:paired-host',
      sessionId: 'b6-slow-edit',
      brief: null,
      notes: [{ id: 'n-deploy', text: '周五部署', createdAt: 100, updatedAt: 100 }],
      updatedAt: 100
    }
    const pendingSaves: {
      notes: ChatMarginMemoRecord['notes']
      deferred: ReturnType<typeof createDeferred<ChatMarginSaveMemoResult>>
    }[] = []
    let clock = 200

    const { bridge } = installMockBridge({
      getMemo: vi.fn(async () => ({ memo: serverMemo, preClearMemo: null })),
      saveMemo: vi.fn((req) => {
        const deferred = createDeferred<ChatMarginSaveMemoResult>()
        pendingSaves.push({ notes: req.notes ?? [], deferred })
        return deferred.promise
      })
    })

    const { container } = render(
      <MemoHarness executionHostId="runtime:paired-host" sessionId="b6-slow-edit" />
    )
    const noteSpan = await screen.findByText('周五部署')

    // 1. Edit "周五部署" -> "周六部署" and press Enter (slow IPC in flight).
    fireEvent.click(noteSpan)
    const editor = container.querySelector<HTMLTextAreaElement>('textarea.orca-cm-plain-editor')!
    fireEvent.change(editor, { target: { value: '周六部署' } })
    fireEvent.keyDown(editor, { key: 'Enter' })
    expect(pendingSaves).toHaveLength(1)
    expect(pendingSaves[0]!.notes.map((n) => n.text)).toEqual(['周六部署'])

    // 2. Before save #1 resolves, edit further to "周六上午部署" and press Enter again.
    fireEvent.change(editor, { target: { value: '周六上午部署' } })
    fireEvent.keyDown(editor, { key: 'Enter' })

    // Release save #1: editor MUST NOT close and MUST automatically persist the newer "周六上午部署" revision.
    const save1 = pendingSaves.shift()!
    clock += 10
    serverMemo = { ...serverMemo, notes: save1.notes, updatedAt: clock }
    await act(async () => {
      save1.deferred.resolve({ memo: serverMemo })
      await save1.deferred.promise
    })

    await waitFor(() => {
      expect(pendingSaves).toHaveLength(1)
    })
    expect(pendingSaves[0]!.notes.map((n) => n.text)).toEqual(['周六上午部署'])
    expect(
      container.querySelector<HTMLTextAreaElement>('textarea.orca-cm-plain-editor')?.value
    ).toBe('周六上午部署')

    // Release save #2: editor closes cleanly and final persisted/rendered note is "周六上午部署".
    const save2 = pendingSaves.shift()!
    clock += 10
    serverMemo = { ...serverMemo, notes: save2.notes, updatedAt: clock }
    await act(async () => {
      save2.deferred.resolve({ memo: serverMemo })
      await save2.deferred.promise
    })
    await waitFor(() => {
      expect(container.querySelector('textarea.orca-cm-plain-editor')).toBeNull()
    })
    expect(screen.getByText('周六上午部署')).toBeDefined()
    expect(serverMemo.notes.map((n) => n.text)).toEqual(['周六上午部署'])

    // 3. Opposite path: Enter immediately followed by blur on the same text deduplicates to 1 saveMemo call.
    vi.mocked(bridge.saveMemo).mockClear()
    fireEvent.click(screen.getByText('周六上午部署'))
    const editor2 = container.querySelector<HTMLTextAreaElement>('textarea.orca-cm-plain-editor')!
    fireEvent.change(editor2, { target: { value: '周六上午十点部署' } })
    fireEvent.keyDown(editor2, { key: 'Enter' })
    fireEvent.blur(editor2)
    expect(bridge.saveMemo).toHaveBeenCalledTimes(1)
    expect(pendingSaves).toHaveLength(1)

    // 4. Failed persistence retains the open draft and allows immediate Enter retry without losing text.
    const failedSave = pendingSaves.shift()!
    await act(async () => {
      failedSave.deferred.reject(new Error('SQLITE_BUSY'))
      await failedSave.deferred.promise.catch(() => undefined)
    })
    const stillOpen = container.querySelector<HTMLTextAreaElement>('textarea.orca-cm-plain-editor')!
    expect(stillOpen).not.toBeNull()
    expect(stillOpen.value).toBe('周六上午十点部署')

    fireEvent.keyDown(stillOpen, { key: 'Enter' })
    expect(pendingSaves).toHaveLength(1)
    const retrySave = pendingSaves.shift()!
    clock += 10
    serverMemo = { ...serverMemo, notes: retrySave.notes, updatedAt: clock }
    await act(async () => {
      retrySave.deferred.resolve({ memo: serverMemo })
      await retrySave.deferred.promise
    })
    await waitFor(() => {
      expect(container.querySelector('textarea.orca-cm-plain-editor')).toBeNull()
    })
    expect(screen.getByText('周六上午十点部署')).toBeDefined()
    expect(serverMemo.notes.map((n) => n.text)).toEqual(['周六上午十点部署'])
  })

  it('persists a second Enter submitted during a slow first save after switching to note B (Wave2 B6 switch)', async () => {
    const createDeferred = <T,>() => {
      let resolve!: (value: T) => void
      let reject!: (reason?: unknown) => void
      const promise = new Promise<T>((res, rej) => {
        resolve = res
        reject = rej
      })
      return { promise, resolve, reject }
    }

    const storageKey = 'runtime:paired-host:b6-switch-note-b'
    let serverMemo: ChatMarginMemoRecord = {
      schemaVersion: 1,
      storageKey,
      executionHostId: 'runtime:paired-host',
      sessionId: 'b6-switch-note-b',
      brief: null,
      notes: [
        { id: 'n-deploy', text: '周五部署', createdAt: 100, updatedAt: 100 },
        { id: 'n-check', text: '核对清单', createdAt: 100, updatedAt: 100 }
      ],
      updatedAt: 100
    }
    const pendingSaves: {
      notes: ChatMarginMemoRecord['notes']
      deferred: ReturnType<typeof createDeferred<ChatMarginSaveMemoResult>>
    }[] = []
    let clock = 200

    installMockBridge({
      getMemo: vi.fn(async () => ({ memo: serverMemo, preClearMemo: null })),
      saveMemo: vi.fn((req) => {
        const deferred = createDeferred<ChatMarginSaveMemoResult>()
        pendingSaves.push({ notes: req.notes ?? [], deferred })
        return deferred.promise
      })
    })

    const { container } = render(
      <MemoHarness executionHostId="runtime:paired-host" sessionId="b6-switch-note-b" />
    )
    await screen.findByText('核对清单')

    fireEvent.click(screen.getByText('周五部署'))
    const editorA = container.querySelector<HTMLTextAreaElement>('textarea.orca-cm-plain-editor')!
    fireEvent.change(editorA, { target: { value: '周六部署' } })
    fireEvent.keyDown(editorA, { key: 'Enter' })
    expect(pendingSaves).toHaveLength(1)
    expect(pendingSaves[0]!.notes.map((n) => n.text)).toEqual(['周六部署', '核对清单'])

    fireEvent.change(editorA, { target: { value: '周六上午部署' } })
    fireEvent.keyDown(editorA, { key: 'Enter' })

    fireEvent.click(screen.getByText('核对清单'))
    expect(
      container.querySelector<HTMLTextAreaElement>('textarea.orca-cm-plain-editor')?.value
    ).toBe('核对清单')

    const save1 = pendingSaves.shift()!
    clock += 10
    serverMemo = { ...serverMemo, notes: save1.notes, updatedAt: clock }
    await act(async () => {
      save1.deferred.resolve({ memo: serverMemo })
      await save1.deferred.promise
    })

    await waitFor(() => {
      expect(pendingSaves).toHaveLength(1)
    })
    expect(pendingSaves[0]!.notes.map((n) => n.text)).toEqual(['周六上午部署', '核对清单'])
    expect(
      container.querySelector<HTMLTextAreaElement>('textarea.orca-cm-plain-editor')?.value
    ).toBe('核对清单')

    const save2 = pendingSaves.shift()!
    clock += 10
    serverMemo = { ...serverMemo, notes: save2.notes, updatedAt: clock }
    await act(async () => {
      save2.deferred.resolve({ memo: serverMemo })
      await save2.deferred.promise
    })
    expect(serverMemo.notes.map((n) => n.text)).toEqual(['周六上午部署', '核对清单'])
    expect(screen.getByText('周六上午部署')).toBeDefined()
    expect(
      container.querySelector<HTMLTextAreaElement>('textarea.orca-cm-plain-editor')?.value
    ).toBe('核对清单')
  })

  it('never persists an uncommitted draft typed after a second Enter during a slow first save and keeps it open (Wave2 B6 keep-typing)', async () => {
    const createDeferred = <T,>() => {
      let resolve!: (value: T) => void
      let reject!: (reason?: unknown) => void
      const promise = new Promise<T>((res, rej) => {
        resolve = res
        reject = rej
      })
      return { promise, resolve, reject }
    }

    const storageKey = 'runtime:paired-host:b6-keep-typing'
    let serverMemo: ChatMarginMemoRecord = {
      schemaVersion: 1,
      storageKey,
      executionHostId: 'runtime:paired-host',
      sessionId: 'b6-keep-typing',
      brief: null,
      notes: [{ id: 'n-deploy', text: '周五部署', createdAt: 100, updatedAt: 100 }],
      updatedAt: 100
    }
    const pendingSaves: {
      notes: ChatMarginMemoRecord['notes']
      deferred: ReturnType<typeof createDeferred<ChatMarginSaveMemoResult>>
    }[] = []
    let clock = 200

    const { bridge } = installMockBridge({
      getMemo: vi.fn(async () => ({ memo: serverMemo, preClearMemo: null })),
      saveMemo: vi.fn((req) => {
        const deferred = createDeferred<ChatMarginSaveMemoResult>()
        pendingSaves.push({ notes: req.notes ?? [], deferred })
        return deferred.promise
      })
    })

    const { container } = render(
      <MemoHarness executionHostId="runtime:paired-host" sessionId="b6-keep-typing" />
    )
    await screen.findByText('周五部署')

    fireEvent.click(screen.getByText('周五部署'))
    const editor = container.querySelector<HTMLTextAreaElement>('textarea.orca-cm-plain-editor')!
    fireEvent.change(editor, { target: { value: '周六部署' } })
    fireEvent.keyDown(editor, { key: 'Enter' })
    expect(pendingSaves).toHaveLength(1)
    expect(pendingSaves[0]!.notes.map((n) => n.text)).toEqual(['周六部署'])

    fireEvent.change(editor, { target: { value: '周六上午部署' } })
    fireEvent.keyDown(editor, { key: 'Enter' })

    fireEvent.change(editor, { target: { value: '周一' } })

    const save1 = pendingSaves.shift()!
    clock += 10
    serverMemo = { ...serverMemo, notes: save1.notes, updatedAt: clock }
    await act(async () => {
      save1.deferred.resolve({ memo: serverMemo })
      await save1.deferred.promise
    })

    await waitFor(() => {
      expect(pendingSaves).toHaveLength(1)
    })
    expect(pendingSaves[0]!.notes.map((n) => n.text)).toEqual(['周六上午部署'])
    expect(
      container.querySelector<HTMLTextAreaElement>('textarea.orca-cm-plain-editor')?.value
    ).toBe('周一')

    const save2 = pendingSaves.shift()!
    clock += 10
    serverMemo = { ...serverMemo, notes: save2.notes, updatedAt: clock }
    await act(async () => {
      save2.deferred.resolve({ memo: serverMemo })
      await save2.deferred.promise
    })
    await waitFor(() => {
      expect(
        container.querySelector<HTMLTextAreaElement>('textarea.orca-cm-plain-editor')?.value
      ).toBe('周一')
    })
    expect(vi.mocked(bridge.saveMemo)).toHaveBeenCalledTimes(2)
    expect(serverMemo.notes.map((n) => n.text)).toEqual(['周六上午部署'])
  })
})
