import type { PointerEvent } from 'react'
import { ArrowDown, ArrowRight, GitFork, Maximize2, Minimize2, Pin, PinOff, X } from 'lucide-react'
import { cn } from '@/lib/class-names'
import type { ChatMarginTreeLayoutDir, ChatMarginTreeNode } from './chat-margins-contracts'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import {
  summarizeTreeActiveStatus,
  type TreePanelResizeDirection
} from './chat-margins-tree-panel-geometry'
import { SessionTreeStatusIndicator, treeStatusColorVar } from './SessionTreeStatusIndicator'

export function SessionTreeHeader({
  nodes,
  layoutDir,
  pinned,
  maximized,
  copy,
  onToggleDir,
  onTogglePinned,
  onToggleMaximized,
  onClose,
  onResetFrame,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onLostPointerCapture
}: {
  nodes: readonly ChatMarginTreeNode[]
  layoutDir: ChatMarginTreeLayoutDir
  pinned: boolean
  maximized: boolean
  copy: ChatMarginsCopy
  onToggleDir: () => void
  onTogglePinned: () => void
  onToggleMaximized: () => void
  onClose: () => void
  onResetFrame: () => void
  onPointerDown: (event: PointerEvent<HTMLDivElement>) => void
  onPointerMove: (event: PointerEvent<HTMLDivElement>) => void
  onPointerUp: (event: PointerEvent<HTMLDivElement>) => void
  onPointerCancel: (event: PointerEvent<HTMLDivElement>) => void
  onLostPointerCapture: (event: PointerEvent<HTMLDivElement>) => void
}): React.JSX.Element {
  const activeSummary = summarizeTreeActiveStatus(nodes)

  return (
    <div
      className="orca-cm-tree-head"
      data-session-tree-head="true"
      title={copy.treeDragTitle}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onLostPointerCapture}
      onDoubleClick={(event) => {
        if (event.target instanceof Element && event.target.closest('button')) {
          return
        }
        onResetFrame()
      }}
    >
      <div className="orca-cm-tree-head-left">
        <GitFork
          size={13}
          strokeWidth={1.8}
          className="orca-cm-tree-head-icon"
          aria-hidden="true"
        />
        <span className="orca-cm-tree-head-title">{copy.treeBadgeLabel}</span>
        <span className="orca-cm-tree-head-count" data-tree-node-count="true">
          {copy.treeNodeCount(nodes.length)}
        </span>
        <span className="orca-cm-tree-head-live">
          {activeSummary ? (
            <span
              className="orca-cm-tree-head-status"
              style={{ color: treeStatusColorVar(activeSummary.status) }}
            >
              <SessionTreeStatusIndicator status={activeSummary.status} />
              <span>{copy.treeActiveCount(activeSummary.status, activeSummary.count)}</span>
            </span>
          ) : (
            <span>{copy.treeAllIdle}</span>
          )}
        </span>
      </div>

      <div className="orca-cm-tree-ops">
        <button
          type="button"
          data-tree-dir-btn="true"
          data-tree-dir={layoutDir}
          className="orca-cm-tree-head-btn"
          title={copy.treeDirSwitchTitle}
          onClick={(event) => {
            event.stopPropagation()
            onToggleDir()
          }}
        >
          {layoutDir === 'horizontal' ? (
            <ArrowRight size={12} strokeWidth={1.9} aria-hidden="true" />
          ) : (
            <ArrowDown size={12} strokeWidth={1.9} aria-hidden="true" />
          )}
          <span>{layoutDir === 'horizontal' ? copy.treeDirHorizontal : copy.treeDirVertical}</span>
        </button>

        <button
          type="button"
          data-tree-pin-btn="true"
          aria-pressed={pinned}
          className={cn('orca-cm-tree-head-btn', pinned && 'is-active')}
          title={copy.treePinTitle}
          onClick={(event) => {
            event.stopPropagation()
            onTogglePinned()
          }}
        >
          {pinned ? (
            <Pin size={12} strokeWidth={1.9} aria-hidden="true" />
          ) : (
            <PinOff size={12} strokeWidth={1.9} aria-hidden="true" />
          )}
          <span>{pinned ? copy.treePinLabel : copy.treeUnpinnedLabel}</span>
        </button>

        <button
          type="button"
          data-tree-maximize-btn="true"
          aria-pressed={maximized}
          className={cn('orca-cm-tree-head-btn', maximized && 'is-active')}
          title={copy.treeMaximizeTitle}
          onClick={(event) => {
            event.stopPropagation()
            onToggleMaximized()
          }}
        >
          {maximized ? (
            <Minimize2 size={12} strokeWidth={1.9} aria-hidden="true" />
          ) : (
            <Maximize2 size={12} strokeWidth={1.9} aria-hidden="true" />
          )}
          <span>{maximized ? copy.treeRestoreLabel : copy.treeMaximizeLabel}</span>
        </button>

        <button
          type="button"
          data-tree-close-btn="true"
          className="orca-cm-tree-head-btn is-icon"
          aria-label={copy.treeCloseLabel}
          title={copy.treeCloseLabel}
          onClick={(event) => {
            event.stopPropagation()
            onClose()
          }}
        >
          <X size={13} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}

export function SessionTreeResizeHandles({
  resizeTitle,
  onResizePointerDown,
  onResizePointerMove,
  onResizeFinish
}: {
  resizeTitle: string
  onResizePointerDown: (
    direction: TreePanelResizeDirection,
    event: PointerEvent<HTMLDivElement>
  ) => void
  onResizePointerMove: (event: PointerEvent<HTMLDivElement>) => void
  onResizeFinish: (pointerId: number, commit: boolean) => void
}): React.JSX.Element {
  return (
    <>
      <div
        className="orca-cm-tree-rz orca-cm-tree-rz-e"
        data-tree-resize="e"
        onPointerDown={(event) => onResizePointerDown('e', event)}
        onPointerMove={onResizePointerMove}
        onPointerUp={(event) => onResizeFinish(event.pointerId, true)}
        onPointerCancel={(event) => onResizeFinish(event.pointerId, false)}
        onLostPointerCapture={(event) => onResizeFinish(event.pointerId, false)}
      />
      <div
        className="orca-cm-tree-rz orca-cm-tree-rz-s"
        data-tree-resize="s"
        onPointerDown={(event) => onResizePointerDown('s', event)}
        onPointerMove={onResizePointerMove}
        onPointerUp={(event) => onResizeFinish(event.pointerId, true)}
        onPointerCancel={(event) => onResizeFinish(event.pointerId, false)}
        onLostPointerCapture={(event) => onResizeFinish(event.pointerId, false)}
      />
      <div
        className="orca-cm-tree-rz orca-cm-tree-rz-se"
        data-tree-resize="se"
        title={resizeTitle}
        onPointerDown={(event) => onResizePointerDown('se', event)}
        onPointerMove={onResizePointerMove}
        onPointerUp={(event) => onResizeFinish(event.pointerId, true)}
        onPointerCancel={(event) => onResizeFinish(event.pointerId, false)}
        onLostPointerCapture={(event) => onResizeFinish(event.pointerId, false)}
      >
        <svg
          width="10"
          height="10"
          viewBox="0 0 10 10"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.3"
          aria-hidden="true"
        >
          <path d="M9 3L3 9M9 6.5L6.5 9" />
        </svg>
      </div>
    </>
  )
}
