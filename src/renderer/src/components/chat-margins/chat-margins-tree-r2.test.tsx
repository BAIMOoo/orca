// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ChatMarginTreeModel } from './chat-margins-contracts'
import { computeChatMarginLayout } from './chat-margins-geometry'
import { getChatMarginsCopy } from './chat-margins-i18n'
import {
  CHAT_MARGINS_PREFS_STORAGE_KEY,
  readChatMarginsPrefs,
  resetChatMarginTreePanelRect,
  resetChatMarginsPrefsForTest,
  setChatMarginTreeLayoutDir,
  setChatMarginTreePanelOpen,
  setChatMarginTreePanelRect,
  setChatMarginTreePinned,
  useChatMarginsPrefs
} from './chat-margins-prefs'
import {
  TREE_PANEL_MIN_HEIGHT_PX,
  TREE_PANEL_MIN_WIDTH_PX,
  clampTreePanelRect
} from './chat-margins-tree-panel-geometry'
import { SessionTreePanel } from './SessionTreePanel'

const copy = getChatMarginsCopy('zh')

function createFiveNodeTree(): ChatMarginTreeModel {
  return {
    rootId: 'root',
    currentNodeId: 'w-cm',
    clearedFromSessionId: null,
    truncated: false,
    nodes: [
      {
        id: 'root',
        parentId: null,
        kind: 'root',
        sessionId: 's-root',
        dispatchId: null,
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: 'Orca Dev CTO · 主聊天',
        meta: '根会话',
        status: 'idle',
        createdAt: 100,
        isCurrent: false
      },
      {
        id: 'g-v32',
        parentId: 'root',
        kind: 'item',
        sessionId: null,
        dispatchId: null,
        botItemId: 'item-32',
        workspaceId: 'wt-1',
        environmentId: null,
        label: 'v3.2 交付',
        meta: '任务组',
        status: 'settled',
        createdAt: 200,
        isCurrent: false
      },
      {
        id: 'w-cm',
        parentId: 'root',
        kind: 'worker',
        sessionId: 's-cm',
        dispatchId: 'disp-cm',
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: '留白调研',
        meta: '进行中 · Gemini',
        status: 'working',
        createdAt: 300,
        isCurrent: true
      },
      {
        id: 'v32-1a',
        parentId: 'g-v32',
        kind: 'worker',
        sessionId: 's-1a',
        dispatchId: 'disp-1a',
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: '1A 后端契约',
        meta: '待收尾',
        status: 'done',
        createdAt: 400,
        isCurrent: false
      },
      {
        id: 'cm-fork',
        parentId: 'w-cm',
        kind: 'fork',
        sessionId: 's-fork',
        dispatchId: null,
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: '布局方案对比',
        meta: '等你处理',
        status: 'needs',
        createdAt: 500,
        isCurrent: false
      }
    ]
  }
}

function createSingleNodeTree(): ChatMarginTreeModel {
  return {
    rootId: 'solo',
    currentNodeId: 'solo',
    clearedFromSessionId: null,
    truncated: false,
    nodes: [
      {
        id: 'solo',
        parentId: null,
        kind: 'root',
        sessionId: 's-solo',
        dispatchId: null,
        botItemId: null,
        workspaceId: 'wt-1',
        environmentId: null,
        label: '独立单会话',
        meta: '',
        status: 'idle',
        createdAt: 100,
        isCurrent: true
      }
    ]
  }
}

function PrefsHarness({
  tree,
  containerWidth,
  containerHeight = 760,
  sessionKey = 'local:s-1',
  contentMaxWidthCss = '46rem'
}: {
  tree: ChatMarginTreeModel
  containerWidth: number
  containerHeight?: number
  sessionKey?: string
  contentMaxWidthCss?: string
}) {
  const prefs = useChatMarginsPrefs()
  const geometry = computeChatMarginLayout({
    containerWidth,
    containerHeight,
    contentMaxWidthCss
  })
  return (
    <div data-chat-outside="true">
      <SessionTreePanel
        sessionKey={sessionKey}
        tree={tree}
        geometry={geometry}
        panelOpen={prefs.treePanelOpen}
        pinned={prefs.treePinned}
        layoutDir={prefs.treeLayoutDir}
        panelRect={prefs.treePanelRect}
        copy={copy}
        onChangePanelOpen={setChatMarginTreePanelOpen}
        onChangePinned={setChatMarginTreePinned}
        onChangeLayoutDir={setChatMarginTreeLayoutDir}
        onCommitPanelRect={setChatMarginTreePanelRect}
        onResetPanelRect={resetChatMarginTreePanelRect}
        onSelectNode={() => undefined}
      />
    </div>
  )
}

describe('chat-margins-tree v2 isolation, frame geometry, and regressions', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetChatMarginsPrefsForTest()
  })

  afterEach(() => {
    cleanup()
    window.localStorage.clear()
    resetChatMarginsPrefsForTest()
  })

  it('degrades single-session and narrow viewports to compact pill and isolates narrow overlay from persisted wide prefs', () => {
    const savedWideRect = { left: 48, top: 72, width: 460, height: 360 }
    setChatMarginTreePanelRect(savedWideRect)
    setChatMarginTreePanelOpen(false)

    // Single-node session on wide screen degrades to quiet compact pill rather than mini anchor.
    const { container, rerender } = render(
      <PrefsHarness tree={createSingleNodeTree()} containerWidth={1440} sessionKey="local:solo" />
    )
    expect(container.querySelector('[data-session-tree-anchor="mini"]')).toBeNull()
    const soloTrigger = container.querySelector<HTMLButtonElement>(
      '[data-session-tree-trigger="true"]'
    )!
    expect(soloTrigger.dataset.treeSingle).toBe('true')
    expect(soloTrigger.classList.contains('is-quiet')).toBe(true)

    // Narrow viewport (560px) degrades multi-node tree to header/edge compact pill.
    rerender(
      <PrefsHarness tree={createFiveNodeTree()} containerWidth={560} sessionKey="local:narrow-a" />
    )
    expect(container.querySelector('[data-session-tree-anchor="pill"]')).not.toBeNull()
    expect(container.querySelector('[data-session-tree-panel="floating"]')).toBeNull()

    // Open, drag, and resize floating panel in narrow mode.
    fireEvent.click(container.querySelector('[data-session-tree-trigger="true"]')!)
    const narrowPanel = container.querySelector<HTMLElement>(
      '[data-session-tree-panel="floating"]'
    )!
    expect(narrowPanel.dataset.treeMode).toBe('narrow')

    const head = container.querySelector<HTMLDivElement>('[data-session-tree-head="true"]')!
    fireEvent.pointerDown(head, { button: 0, pointerId: 1, clientX: 100, clientY: 60 })
    fireEvent.pointerMove(head, { pointerId: 1, clientX: 180, clientY: 140 })
    fireEvent.pointerUp(head, { pointerId: 1 })

    const rzSe = container.querySelector<HTMLDivElement>('[data-tree-resize="se"]')!
    fireEvent.pointerDown(rzSe, { button: 0, pointerId: 2, clientX: 400, clientY: 400 })
    fireEvent.pointerMove(rzSe, { pointerId: 2, clientX: 330, clientY: 310 })
    fireEvent.pointerUp(rzSe, { pointerId: 2 })

    // Wide persisted prefs MUST remain completely unpolluted by narrow actions.
    expect(readChatMarginsPrefs().treePanelOpen).toBe(false)
    expect(readChatMarginsPrefs().treePanelRect).toEqual(savedWideRect)

    // Switching sessions while narrow isolates transient overlay per session.
    rerender(
      <PrefsHarness tree={createFiveNodeTree()} containerWidth={560} sessionKey="local:narrow-b" />
    )
    expect(container.querySelector('[data-session-tree-panel="floating"]')).toBeNull()

    // Returning to wide viewport keeps wide closed state and restores exact persisted wide rect on open.
    rerender(
      <PrefsHarness tree={createFiveNodeTree()} containerWidth={1440} sessionKey="local:narrow-a" />
    )
    expect(container.querySelector('[data-session-tree-panel="floating"]')).toBeNull()
    fireEvent.click(container.querySelector('[data-session-tree-trigger="true"]')!)
    const widePanel = container.querySelector<HTMLElement>('[data-session-tree-panel="floating"]')!
    expect(widePanel.dataset.treeMode).toBe('wide')
    expect(widePanel.style.left).toBe('48px')
    expect(widePanel.style.top).toBe('72px')
    expect(widePanel.style.width).toBe('460px')
    expect(widePanel.style.height).toBe('360px')
  })

  it('supports drag threshold, e/s/se resize clamping, maximize/restore, header double-click reset, pin outside-click, and Escape focus restore', () => {
    const { container } = render(
      <PrefsHarness tree={createFiveNodeTree()} containerWidth={1440} containerHeight={820} />
    )

    const trigger = container.querySelector<HTMLButtonElement>(
      '[data-session-tree-trigger="true"]'
    )!
    trigger.focus()
    fireEvent.click(trigger)

    const panel = container.querySelector<HTMLElement>('[data-session-tree-panel="floating"]')!
    const head = container.querySelector<HTMLDivElement>('[data-session-tree-head="true"]')!
    const initialLeft = Number.parseInt(panel.style.left, 10)
    const initialWidth = Number.parseInt(panel.style.width, 10)

    // Sub-threshold movement (< 4px) does not move or commit rect.
    fireEvent.pointerDown(head, { button: 0, pointerId: 1, clientX: 100, clientY: 60 })
    fireEvent.pointerMove(head, { pointerId: 1, clientX: 102, clientY: 61 })
    fireEvent.pointerUp(head, { pointerId: 1 })
    expect(readChatMarginsPrefs().treePanelRect).toBeNull()

    // Drag across chat body (> 4px) moves freely and persists clamped rect.
    fireEvent.pointerDown(head, { button: 0, pointerId: 2, clientX: 100, clientY: 60 })
    fireEvent.pointerMove(head, { pointerId: 2, clientX: 420, clientY: 180 })
    fireEvent.pointerUp(head, { pointerId: 2 })
    expect(readChatMarginsPrefs().treePanelRect?.left).toBe(initialLeft + 320)

    // Resize below minimum clamps strictly to >= 300x240.
    const rzSe = container.querySelector<HTMLDivElement>('[data-tree-resize="se"]')!
    fireEvent.pointerDown(rzSe, { button: 0, pointerId: 3, clientX: 800, clientY: 500 })
    fireEvent.pointerMove(rzSe, { pointerId: 3, clientX: 100, clientY: 100 })
    fireEvent.pointerUp(rzSe, { pointerId: 3 })
    expect(readChatMarginsPrefs().treePanelRect?.width).toBe(TREE_PANEL_MIN_WIDTH_PX)
    expect(readChatMarginsPrefs().treePanelRect?.height).toBe(TREE_PANEL_MIN_HEIGHT_PX)

    // Resize e and s handles expand cleanly within pane bounds.
    const rzE = container.querySelector<HTMLDivElement>('[data-tree-resize="e"]')!
    fireEvent.pointerDown(rzE, { button: 0, pointerId: 4, clientX: 500, clientY: 200 })
    fireEvent.pointerMove(rzE, { pointerId: 4, clientX: 620, clientY: 200 })
    fireEvent.pointerUp(rzE, { pointerId: 4 })
    expect(readChatMarginsPrefs().treePanelRect?.width).toBe(TREE_PANEL_MIN_WIDTH_PX + 120)

    // Maximize expands to ~88% x 84% centered without erasing saved rect; Restore brings saved rect back.
    const maxBtn = container.querySelector<HTMLButtonElement>('[data-tree-maximize-btn="true"]')!
    fireEvent.click(maxBtn)
    expect(panel.dataset.treeMaximized).toBe('true')
    expect(Number.parseInt(panel.style.width, 10)).toBeGreaterThan(1200)
    fireEvent.click(maxBtn)
    expect(panel.dataset.treeMaximized).toBe('false')
    expect(Number.parseInt(panel.style.width, 10)).toBe(TREE_PANEL_MIN_WIDTH_PX + 120)

    // Double-click header resets position/size back to default rect.
    fireEvent.doubleClick(head)
    expect(readChatMarginsPrefs().treePanelRect).toBeNull()
    expect(Number.parseInt(panel.style.width, 10)).toBe(initialWidth)

    // Pinned (default true): clicking outside chat keeps panel open.
    const outside = container.querySelector<HTMLElement>('[data-chat-outside="true"]')!
    fireEvent.pointerDown(outside)
    expect(container.querySelector('[data-session-tree-panel="floating"]')).not.toBeNull()

    // Unpin: clicking outside chat auto-collapses floating panel.
    const pinBtn = container.querySelector<HTMLButtonElement>('[data-tree-pin-btn="true"]')!
    expect(pinBtn.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(pinBtn)
    expect(readChatMarginsPrefs().treePinned).toBe(false)
    fireEvent.pointerDown(outside)
    expect(container.querySelector('[data-session-tree-panel="floating"]')).toBeNull()

    // Reopen and press Escape: closes panel and restores focus to trigger.
    fireEvent.click(trigger)
    expect(container.querySelector('[data-session-tree-panel="floating"]')).not.toBeNull()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(container.querySelector('[data-session-tree-panel="floating"]')).toBeNull()
    expect(document.activeElement).toBe(trigger)

    // Extreme container shrink clamping keeps panel strictly inside pane safe bounds.
    const clampedTiny = clampTreePanelRect(
      { left: 900, top: 700, width: 600, height: 500 },
      280,
      240,
      38
    )
    expect(clampedTiny.left).toBeGreaterThanOrEqual(8)
    expect(clampedTiny.top).toBeGreaterThanOrEqual(38)
    expect(clampedTiny.left + clampedTiny.width).toBeLessThanOrEqual(280 - 8)
    expect(clampedTiny.top + clampedTiny.height).toBeLessThanOrEqual(240 - 8)
  })

  it('preserves existing v1 memo prefs across tree v2 upgrades and actions and keeps reduced-motion fallback in CSS', () => {
    window.localStorage.setItem(
      CHAT_MARGINS_PREFS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        treeSpanPreset: 'compact',
        treePanelCollapsed: false,
        memoCollapsed: true,
        memoLifted: true,
        memoPosition: { left: 512, top: 128 },
        preferredBriefModelId: 'opt-mini'
      })
    )
    resetChatMarginsPrefsForTest()

    const loaded = readChatMarginsPrefs()
    expect(loaded.treePanelOpen).toBe(false)
    expect(loaded.memoCollapsed).toBe(true)
    expect(loaded.memoLifted).toBe(true)
    expect(loaded.memoPosition).toEqual({ left: 512, top: 128 })
    expect(loaded.preferredBriefModelId).toBe('opt-mini')

    // Operate all tree prefs setters and verify memo prefs stay bit-for-bit untouched.
    setChatMarginTreePanelOpen(true)
    setChatMarginTreeLayoutDir('vertical')
    setChatMarginTreePinned(false)
    setChatMarginTreePanelRect({ left: 60, top: 80, width: 420, height: 320 })
    setChatMarginTreePanelOpen(false)

    resetChatMarginsPrefsForTest()
    const reloaded = readChatMarginsPrefs()
    expect(reloaded.memoCollapsed).toBe(true)
    expect(reloaded.memoLifted).toBe(true)
    expect(reloaded.memoPosition).toEqual({ left: 512, top: 128 })
    expect(reloaded.preferredBriefModelId).toBe('opt-mini')
    expect(reloaded.treeLayoutDir).toBe('vertical')
    expect(reloaded.treePinned).toBe(false)
    expect(reloaded.treePanelRect).toEqual({ left: 60, top: 80, width: 420, height: 320 })

    // Verify reduced-motion fallback disables working spinner animation cleanly.
    const css = readFileSync(resolve(__dirname, 'chat-margins.css'), 'utf8')
    expect(css).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*\.orca-cm-sdot\.is-working\s*\{[^}]*animation:\s*none;/
    )
  })
})
