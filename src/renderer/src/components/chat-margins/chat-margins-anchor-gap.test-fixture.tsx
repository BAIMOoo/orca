import { render, type RenderResult } from '@testing-library/react'
import { useRef } from 'react'
import type { ChatMarginBriefState, ChatMarginTreeModel } from './chat-margins-contracts'
import type { ChatMarginGeometry } from './chat-margins-geometry'
import { getChatMarginsCopy } from './chat-margins-i18n'
import { SessionMemoPanel } from './SessionMemoPanel'
import { SessionTreeAnchor } from './SessionTreeAnchor'
import { useChatMarginGeometry } from './use-chat-margin-geometry'

const copy = getChatMarginsCopy('zh')

export function makeRect(left: number, top: number, width: number, height: number): DOMRect {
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

export const sampleTree: ChatMarginTreeModel = {
  rootId: 'root-1',
  currentNodeId: 'child-1',
  clearedFromSessionId: null,
  truncated: false,
  nodes: [
    {
      id: 'root-1',
      parentId: null,
      kind: 'root',
      sessionId: 's-root',
      dispatchId: null,
      botItemId: null,
      workspaceId: null,
      environmentId: null,
      label: '父会话',
      meta: '',
      status: 'done',
      createdAt: null,
      isCurrent: false
    },
    {
      id: 'child-1',
      parentId: 'root-1',
      kind: 'worker',
      sessionId: 's-child',
      dispatchId: null,
      botItemId: null,
      workspaceId: null,
      environmentId: null,
      label: '当前派生会话',
      meta: '',
      status: 'working',
      createdAt: null,
      isCurrent: true
    }
  ]
}

export function GeometryProbe({
  rootElement,
  onGeometry
}: {
  rootElement: HTMLElement
  onGeometry: (geometry: ChatMarginGeometry) => void
}): React.JSX.Element {
  const rootRef = useRef<HTMLElement | null>(rootElement)
  rootRef.current = rootElement
  const { geometry } = useChatMarginGeometry({
    rootRef,
    groupId: undefined,
    tabId: 'tab-1',
    isVisible: true,
    contentMaxWidthToken: '46rem'
  })
  onGeometry(geometry)
  return (
    <output
      data-probe-tree-top={geometry.treeDockedTopPx}
      data-probe-memo-top={geometry.memoDockedTopPx}
      data-probe-top-inset={geometry.topInsetPx}
    />
  )
}

export function MemoPanelFixture({
  geometry,
  collapsed = false,
  brief = null
}: {
  geometry: ChatMarginGeometry
  collapsed?: boolean
  brief?: ChatMarginBriefState | null
}): React.JSX.Element {
  return (
    <SessionMemoPanel
      rootRef={{ current: null }}
      sessionKey="local:s-child"
      geometry={geometry}
      isVisible
      collapsed={collapsed}
      lifted={false}
      floatingPosition={null}
      preferredModelId={null}
      brief={brief}
      notes={[]}
      preClearMemo={null}
      preClearCarried={false}
      generating={false}
      errorMessage={null}
      models={[
        {
          id: 'm1',
          agentId: 'codex',
          model: 'gpt-5-mini',
          label: 'GPT-5 Mini',
          isDefault: true,
          leavesCliHistory: false
        },
        {
          id: 'm2',
          agentId: 'claude',
          model: 'haiku',
          label: 'Claude Haiku',
          isDefault: false,
          leavesCliHistory: false
        }
      ]}
      copy={copy}
      onLoadModels={() => undefined}
      onSelectModelId={() => undefined}
      onChangeCollapsed={() => undefined}
      onCommitFloatingPosition={() => undefined}
      onResetDock={() => undefined}
      onTriggerBrief={() => undefined}
      onAddNote={() => true}
      onUpdateNote={() => true}
      onDeleteNote={() => true}
      onCarryOverPreClear={() => true}
    />
  )
}

export function TreeAnchorFixture({
  geometry
}: {
  geometry: ChatMarginGeometry
}): React.JSX.Element {
  return (
    <SessionTreeAnchor
      tree={sampleTree}
      geometry={geometry}
      panelOpen={false}
      copy={copy}
      anchorRef={{ current: null }}
      triggerRef={{ current: null }}
      onOpenPanel={() => undefined}
      onJumpNode={() => undefined}
    />
  )
}

export function renderDockedMemo(geometry: ChatMarginGeometry, collapsed = false): RenderResult {
  return render(<MemoPanelFixture geometry={geometry} collapsed={collapsed} />)
}

export function createMockResizeObserver(): {
  MockResizeObserver: new (cb: ResizeObserverCallback) => ResizeObserver
  observed: Set<Element>
  triggerAll: () => void
} {
  const observed = new Set<Element>()
  const instances: { observer: ResizeObserver; cb: ResizeObserverCallback }[] = []
  class MockResizeObserver implements ResizeObserver {
    constructor(cb: ResizeObserverCallback) {
      instances.push({ observer: this, cb })
    }
    observe(target: Element): void {
      observed.add(target)
    }
    unobserve(target: Element): void {
      observed.delete(target)
    }
    disconnect(): void {
      observed.clear()
    }
  }
  return {
    MockResizeObserver,
    observed,
    triggerAll: () => {
      for (const { observer, cb } of instances) {
        cb([], observer)
      }
    }
  }
}

export function createWorkerBannerDom(): {
  banner: HTMLDivElement
  liveStatus: HTMLSpanElement
  titleEl: HTMLParagraphElement
  progressEl: HTMLSpanElement
} {
  const banner = document.createElement('div')
  banner.dataset.tone = 'quiet'
  banner.className = 'shrink-0 px-2 native-chat-worker-auto-close-banner'
  const liveStatus = document.createElement('span')
  liveStatus.setAttribute('role', 'status')
  const titleEl = document.createElement('p')
  titleEl.textContent = '已完成 · 1:26后关闭'
  const keepOpenBtn = document.createElement('button')
  keepOpenBtn.textContent = '保持打开'
  const progressEl = document.createElement('span')
  progressEl.style.transform = 'scaleX(0.72)'
  banner.append(liveStatus, titleEl, keepOpenBtn, progressEl)
  return { banner, liveStatus, titleEl, progressEl }
}
