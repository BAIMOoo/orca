import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { cn } from '@/lib/class-names'
import type {
  ChatMarginTreeLayoutDir,
  ChatMarginTreeModel,
  ChatMarginTreeNode
} from './chat-margins-contracts'
import type { ChatMarginGeometry } from './chat-margins-geometry'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import type { ChatMarginNodeOpenOutcome } from './chat-margins-navigation'
import type { ChatMarginFloatingRect } from './chat-margins-prefs'
import {
  TREE_CARD_HEIGHT_PX,
  TREE_CARD_WIDTH_PX,
  computeSessionTreeLayout,
  computeSideBranchCollapseIds,
  type PositionedTreeNode
} from './chat-margins-tree-layout'
import {
  clampTreePanelRect,
  getDefaultTreePanelRect,
  getMaximizedTreePanelRect,
  isWideTreePanelMode
} from './chat-margins-tree-panel-geometry'
import { SessionTreeAnchor } from './SessionTreeAnchor'
import { SessionTreeCanvas, type SessionTreeFitRequest } from './SessionTreeCanvas'
import { SessionTreeHeader, SessionTreeResizeHandles } from './SessionTreeHeader'
import { useSessionTreeFrameDrag } from './use-session-tree-frame-drag'

const HEADER_HEIGHT_PX = 38

type NarrowOverlayState = {
  sessionKey: string
  open: boolean
  pinned: boolean
  layoutDir: ChatMarginTreeLayoutDir | null
  rect: ChatMarginFloatingRect | null
}

export function SessionTreePanel({
  rootRef,
  sessionKey = '',
  tree,
  geometry,
  panelOpen,
  pinned,
  layoutDir,
  panelRect,
  copy,
  onChangePanelOpen,
  onChangePinned,
  onChangeLayoutDir,
  onCommitPanelRect,
  onResetPanelRect,
  onSelectNode
}: {
  rootRef?: RefObject<HTMLElement | null>
  sessionKey?: string
  tree: ChatMarginTreeModel
  geometry: ChatMarginGeometry
  panelOpen: boolean
  pinned: boolean
  layoutDir: ChatMarginTreeLayoutDir
  panelRect: ChatMarginFloatingRect | null
  copy: ChatMarginsCopy
  onChangePanelOpen: (open: boolean) => void
  onChangePinned: (pinned: boolean) => void
  onChangeLayoutDir: (dir: ChatMarginTreeLayoutDir) => void
  onCommitPanelRect: (rect: ChatMarginFloatingRect) => void
  onResetPanelRect: () => void
  onSelectNode: (
    node: PositionedTreeNode,
    toggleBranch: (nodeId: string) => void
  ) => ChatMarginNodeOpenOutcome | void
}): React.JSX.Element {
  const anchorRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLElement | null>(null)

  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(() => new Set())
  const [narrowOverlay, setNarrowOverlay] = useState<NarrowOverlayState | null>(null)
  const [maximized, setMaximized] = useState(false)
  const [fitRequest, setFitRequest] = useState<SessionTreeFitRequest>({
    mode: 'smart',
    smooth: false,
    seq: 0
  })

  const isWideMode = isWideTreePanelMode(geometry)
  const activeNarrow =
    !isWideMode && narrowOverlay !== null && narrowOverlay.sessionKey === sessionKey
      ? narrowOverlay
      : null

  const effectiveOpen = isWideMode ? panelOpen : (activeNarrow?.open ?? false)
  const effectivePinned = isWideMode ? pinned : (activeNarrow?.pinned ?? true)
  const effectiveLayoutDir = isWideMode ? layoutDir : (activeNarrow?.layoutDir ?? layoutDir)
  const persistedRect = isWideMode ? panelRect : (activeNarrow?.rect ?? null)

  const updateNarrowOverlay = (patch: Partial<Omit<NarrowOverlayState, 'sessionKey'>>): void => {
    setNarrowOverlay((prev) => {
      const base =
        prev && prev.sessionKey === sessionKey
          ? prev
          : { sessionKey, open: true, pinned: true, layoutDir: null, rect: null }
      return { ...base, ...patch }
    })
  }

  const stageWidth = geometry.containerWidth
  const stageHeight = geometry.containerHeight

  const baseRect = useMemo(() => {
    if (maximized) {
      return getMaximizedTreePanelRect({
        containerWidth: stageWidth,
        containerHeight: stageHeight,
        topInsetPx: geometry.topInsetPx
      })
    }
    if (persistedRect) {
      return clampTreePanelRect(persistedRect, stageWidth, stageHeight, geometry.topInsetPx)
    }
    return getDefaultTreePanelRect(
      { containerWidth: stageWidth, containerHeight: stageHeight, topInsetPx: geometry.topInsetPx },
      isWideMode
    )
  }, [geometry.topInsetPx, isWideMode, maximized, persistedRect, stageHeight, stageWidth])

  const frameDrag = useSessionTreeFrameDrag({
    rootRef,
    resolvedRect: baseRect,
    stageWidth,
    stageHeight,
    topInsetPx: geometry.topInsetPx,
    maximized,
    onExitMaximized: () => setMaximized(false),
    onCommitRect: (rect) => {
      if (isWideMode) {
        onCommitPanelRect(rect)
      } else {
        updateNarrowOverlay({ rect })
      }
    }
  })

  const resolvedRect = frameDrag.liveFrameRect
    ? clampTreePanelRect(frameDrag.liveFrameRect, stageWidth, stageHeight, geometry.topInsetPx)
    : baseRect

  const layout = useMemo(
    () =>
      computeSessionTreeLayout({
        nodes: tree.nodes,
        rootId: tree.rootId,
        currentNodeId: tree.currentNodeId,
        direction: effectiveLayoutDir,
        collapsedIds
      }),
    [collapsedIds, effectiveLayoutDir, tree.currentNodeId, tree.nodes, tree.rootId]
  )

  const sideBranchesToFold = useMemo(
    () => computeSideBranchCollapseIds(layout, tree.currentNodeId),
    [layout, tree.currentNodeId]
  )

  const requestFit = (mode: SessionTreeFitRequest['mode'], smooth: boolean): void => {
    setFitRequest((prev) => ({ mode, smooth, seq: prev.seq + 1 }))
  }

  const closePanel = (restoreFocus: boolean): void => {
    setMaximized(false)
    frameDrag.resetInteraction()
    if (isWideMode) {
      onChangePanelOpen(false)
    } else {
      updateNarrowOverlay({ open: false })
    }
    if (restoreFocus && triggerRef.current?.isConnected) {
      triggerRef.current.focus()
    }
  }

  const openPanel = (): void => {
    if (effectiveOpen) {
      return
    }
    setMaximized(false)
    requestFit('smart', false)
    if (isWideMode) {
      onChangePanelOpen(true)
    } else {
      updateNarrowOverlay({ open: true })
    }
  }

  const toggleBranch = (nodeId: string): void => {
    if (!layout.collapsibleIds.includes(nodeId)) {
      return
    }
    setCollapsedIds((prev) => {
      const next = new Set(prev)
      if (next.has(nodeId)) {
        next.delete(nodeId)
      } else {
        next.add(nodeId)
      }
      return next
    })
  }

  const handleToggleFoldSiblings = (): void => {
    if (collapsedIds.size > 0) {
      setCollapsedIds(new Set())
    } else if (sideBranchesToFold.size > 0) {
      setCollapsedIds(sideBranchesToFold)
    }
    requestFit('fit', true)
  }

  const handleJumpRawNode = (node: ChatMarginTreeNode): void => {
    const positioned = layout.nodes.find((entry) => entry.node.id === node.id)
    if (positioned) {
      onSelectNode(positioned, toggleBranch)
      return
    }
    onSelectNode(
      {
        node,
        parentId: node.parentId,
        x: 0,
        y: 0,
        width: TREE_CARD_WIDTH_PX,
        height: TREE_CARD_HEIGHT_PX,
        depth: 0,
        hasChildren: false,
        hasVisibleChildren: false,
        isCollapsed: false,
        hiddenDescendantCount: 0,
        isActive: node.id === tree.currentNodeId,
        isOnActivePath: true
      },
      toggleBranch
    )
  }

  useEffect(() => {
    if (!effectiveOpen) {
      return
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        closePanel(true)
      }
    }
    const onPointerDown = (event: globalThis.PointerEvent): void => {
      if (effectivePinned || !(event.target instanceof Node)) {
        return
      }
      if (panelRef.current?.contains(event.target) || anchorRef.current?.contains(event.target)) {
        return
      }
      closePanel(false)
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
    }
  })

  const handleResetFrame = (): void => {
    setMaximized(false)
    frameDrag.resetInteraction()
    if (isWideMode) {
      onResetPanelRect()
    } else {
      updateNarrowOverlay({ rect: null })
    }
    requestFit('smart', true)
  }

  const handleToggleDir = (): void => {
    const nextDir: ChatMarginTreeLayoutDir =
      effectiveLayoutDir === 'horizontal' ? 'vertical' : 'horizontal'
    if (isWideMode) {
      onChangeLayoutDir(nextDir)
    } else {
      updateNarrowOverlay({ layoutDir: nextDir })
    }
    requestFit('smart', true)
  }

  const handleTogglePinned = (): void => {
    const nextPinned = !effectivePinned
    if (isWideMode) {
      onChangePinned(nextPinned)
    } else {
      updateNarrowOverlay({ pinned: nextPinned })
    }
  }

  return (
    <>
      <SessionTreeAnchor
        tree={tree}
        geometry={geometry}
        panelOpen={effectiveOpen}
        copy={copy}
        anchorRef={anchorRef}
        triggerRef={triggerRef}
        onOpenPanel={openPanel}
        onJumpNode={handleJumpRawNode}
      />

      {effectiveOpen ? (
        <section
          ref={panelRef}
          className={cn(
            'orca-cm-tree-float',
            frameDrag.isInteracting && 'is-interacting',
            maximized && 'is-maximized'
          )}
          style={{
            left: resolvedRect.left,
            top: resolvedRect.top,
            width: resolvedRect.width,
            height: resolvedRect.height
          }}
          aria-label={copy.treeRegionLabel}
          data-session-tree-panel="floating"
          data-tree-mode={isWideMode ? 'wide' : 'narrow'}
          data-tree-pinned={effectivePinned ? 'true' : 'false'}
          data-tree-maximized={maximized ? 'true' : 'false'}
          data-native-chat-typing-redirect-ignore="true"
        >
          <SessionTreeHeader
            nodes={tree.nodes}
            layoutDir={effectiveLayoutDir}
            pinned={effectivePinned}
            maximized={maximized}
            copy={copy}
            onToggleDir={handleToggleDir}
            onTogglePinned={handleTogglePinned}
            onToggleMaximized={() => {
              setMaximized((prev) => !prev)
              requestFit('fit', true)
            }}
            onClose={() => closePanel(true)}
            onResetFrame={handleResetFrame}
            onPointerDown={frameDrag.onHeaderPointerDown}
            onPointerMove={frameDrag.onHeaderPointerMove}
            onPointerUp={(event) => frameDrag.onFramePointerFinish(event.pointerId, true)}
            onPointerCancel={(event) => frameDrag.onFramePointerFinish(event.pointerId, false)}
            onLostPointerCapture={(event) => frameDrag.onFramePointerFinish(event.pointerId, false)}
          />

          <SessionTreeCanvas
            layout={layout}
            truncated={tree.truncated}
            hasCollapsedBranches={collapsedIds.size > 0}
            canFoldSiblings={sideBranchesToFold.size > 0}
            fallbackViewportWidth={Math.max(200, resolvedRect.width - 2)}
            fallbackViewportHeight={Math.max(160, resolvedRect.height - HEADER_HEIGHT_PX)}
            fitRequest={fitRequest}
            copy={copy}
            onSelectNode={(item) => onSelectNode(item, toggleBranch)}
            onToggleBranch={toggleBranch}
            onToggleFoldSiblings={handleToggleFoldSiblings}
          />

          <SessionTreeResizeHandles
            resizeTitle={copy.treeResizeTitle}
            onResizePointerDown={frameDrag.onResizePointerDown}
            onResizePointerMove={frameDrag.onResizePointerMove}
            onResizeFinish={frameDrag.onFramePointerFinish}
          />
        </section>
      ) : null}
    </>
  )
}
