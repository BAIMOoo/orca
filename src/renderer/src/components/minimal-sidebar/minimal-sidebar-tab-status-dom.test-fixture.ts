import React from 'react'
import { DndContext, useDndContext } from '@dnd-kit/core'
import { render, type RenderResult } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import SortableTab from '@/components/tab-bar/terminal-tabs/SortableTab'
import TabDragPreview from '@/components/tab-group/drag/TabDragPreview'
import { isTabDragData, type TabDragItemData } from '@/components/tab-group/drag/tab-drag-data'
import { serverLayoutForDesktop } from '@/runtime/workspace-layout/server/server-layout-frame-ids'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import type { MinimalSidebarTabStatusIndex } from './minimal-sidebar-tab-status'
import { FIXED_NOW, termTab, type TypedTab } from './minimal-sidebar-tab-status.test-fixture'
import {
  MinimalTabStatusContext,
  type MinimalTabStatusSource
} from './use-minimal-sidebar-tab-status'

export function createLiveTabStatusSource(initial: MinimalSidebarTabStatusIndex | null) {
  let current = initial
  const listeners = new Set<() => void>()
  const source: MinimalTabStatusSource = {
    getSnapshot: () => current,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
  return {
    source,
    publish(next: MinimalSidebarTabStatusIndex | null): void {
      current = next
      for (const listener of listeners) {
        listener()
      }
    }
  }
}

export function greyContrastRatio(a: number, b: number): number {
  const lum = (v: number): number => {
    const s = v / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05)
}

export const makeRoomTab = (id: string, entityId: string, worktreeId: string): Tab => ({
  id,
  entityId,
  worktreeId,
  groupId: 'group-1',
  contentType: 'room',
  label: 'Design Room',
  customLabel: null,
  color: null,
  sortOrder: 0,
  createdAt: FIXED_NOW - 10_000,
  executionHostId: 'local'
})

export function mirrorPairedTerminal(
  worktreeId: string,
  hostTabId: string,
  leafId: string,
  environmentId: string
) {
  const mirrored = serverLayoutForDesktop(
    {
      worktreeId,
      groups: [{ id: 'group-1', tabIds: [hostTabId] }],
      tabs: [
        {
          id: hostTabId,
          entityId: hostTabId,
          kind: 'terminal',
          executionHostId: 'local',
          createdAt: FIXED_NOW,
          customTitle: null,
          color: null,
          terminal: {
            root: { type: 'leaf', leafId },
            panes: [{ leafId, ptyId: 'pty-1' }]
          }
        }
      ],
      editorFiles: [],
      browserTabs: []
    },
    environmentId,
    () => 'handle-1'
  ).tabs[0]!
  return {
    tab: termTab(mirrored.id, mirrored.entityId, worktreeId, mirrored.executionHostId),
    layouts: { [mirrored.entityId]: { root: mirrored.terminal!.root } }
  }
}

export function makeFrozenSessionDrag(tab: TypedTab, label: string): TabDragItemData {
  return Object.freeze({
    kind: 'tab',
    worktreeId: tab.worktreeId,
    groupId: 'group-1',
    unifiedTabId: tab.id,
    visibleTabId: tab.id,
    tabType: 'agent-session',
    label,
    agent: 'codex',
    leadingIcon: {
      kind: 'terminal',
      agent: 'codex',
      activityStatus: 'inactive',
      showUnreadActivity: true,
      minimalStatusLookup: {
        worktreeId: tab.worktreeId,
        tabType: 'agent-session',
        unifiedTabId: tab.id,
        entityId: tab.entityId
      }
    }
  } satisfies TabDragItemData)
}

export function renderDragPreview(
  source: MinimalTabStatusSource,
  drag: TabDragItemData
): RenderResult {
  return render(
    React.createElement(
      MinimalTabStatusContext.Provider,
      { value: source },
      React.createElement(TabDragPreview, { drag })
    )
  )
}

export function renderTypedTab(
  sourceOrIndex: MinimalTabStatusSource | MinimalSidebarTabStatusIndex | null,
  tab: Pick<TypedTab, 'id' | 'entityId' | 'worktreeId'> & {
    contentType: 'agent-session' | 'terminal' | 'room'
  },
  o: {
    title: string
    isActive: boolean
    unread?: boolean
    identityDetail?: string
    color?: string | null
    isExpanded?: boolean
    agent?: 'codex' | null
    fork?: { markedTitle: string; describeSource: () => string }
    onDragCaptured?: (drag: TabDragItemData) => void
  }
): RenderResult {
  const noop = (): void => {}
  const visibleTabId = tab.contentType === 'terminal' ? tab.entityId : tab.id
  const source: MinimalTabStatusSource =
    sourceOrIndex && 'getSnapshot' in sourceOrIndex
      ? sourceOrIndex
      : { getSnapshot: () => sourceOrIndex, subscribe: () => () => {} }
  function CaptureDrag(): null {
    const { draggableNodes } = useDndContext()
    const current: unknown = draggableNodes.get(visibleTabId)?.data.current
    if (isTabDragData(current)) {
      o.onDragCaptured?.(current)
    }
    return null
  }
  return render(
    React.createElement(
      MinimalTabStatusContext.Provider,
      { value: source },
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(
          DndContext,
          null,
          React.createElement(SortableTab, {
            tab: {
              id: visibleTabId,
              worktreeId: tab.worktreeId,
              title: o.title,
              customTitle: null,
              color: o.color ?? null
            },
            agent: o.agent !== undefined ? o.agent : tab.contentType === 'room' ? null : 'codex',
            unifiedTabId: tab.id,
            groupId: 'group-1',
            tabCount: 2,
            hasTabsToRight: true,
            hasTabsToLeft: false,
            isActive: o.isActive,
            isPinned: false,
            isExpanded: o.isExpanded ?? false,
            onActivate: noop,
            onClose: noop,
            onCloseOthers: noop,
            onCloseToRight: noop,
            onCloseToLeft: noop,
            onSetCustomTitle: noop,
            onSetTabColor: noop,
            onTogglePin: noop,
            onToggleExpand: noop,
            dragData: {
              kind: 'tab',
              worktreeId: tab.worktreeId,
              groupId: 'group-1',
              unifiedTabId: tab.id,
              visibleTabId,
              tabType: tab.contentType,
              label: o.title
            },
            nativeChat:
              tab.contentType === 'agent-session'
                ? { sessionId: tab.entityId, agent: 'codex' }
                : undefined,
            identityDetail: o.identityDetail,
            fork: o.fork,
            unread: o.unread ?? false
          }),
          o.onDragCaptured ? React.createElement(CaptureDrag) : null
        )
      )
    )
  )
}
