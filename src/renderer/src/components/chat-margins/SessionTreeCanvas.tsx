import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { cn } from '@/lib/class-names'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import {
  computeFitTreeCamera,
  computeFocusNodeCamera,
  computePanToRevealNode,
  readLiveTreeWorldCamera,
  zoomTreeCameraAtPoint,
  type PositionedTreeNode,
  type SessionTreeCamera,
  type SessionTreeLayoutResult
} from './chat-margins-tree-layout'
import { TREE_TOOLTIP_BOTTOM_CLEARANCE_PX } from './chat-margins-tree-panel-geometry'
import { SessionTreeEdges, SessionTreeToolbar, SessionTreeTooltip } from './SessionTreeCanvasChrome'
import { useSessionTreeCameraMotion } from './use-session-tree-camera-motion'
import { useSessionTreeTooltip } from './use-session-tree-tooltip'
import { SessionTreeNodeCard } from './SessionTreeNodeCard'

export type SessionTreeFitRequest = {
  mode: 'smart' | 'fit' | 'focus'
  smooth: boolean
  seq: number
}

const WHEEL_ZOOM_STEP = 1.12
const BUTTON_ZOOM_STEP = 1.2

export function SessionTreeCanvas({
  layout,
  truncated,
  hasCollapsedBranches,
  canFoldSiblings,
  fallbackViewportWidth,
  fallbackViewportHeight,
  fitRequest,
  frameInteracting,
  copy,
  onSelectNode,
  onToggleBranch,
  onToggleFoldSiblings,
  onRevealCurrentNode
}: {
  layout: SessionTreeLayoutResult
  truncated: boolean
  hasCollapsedBranches: boolean
  canFoldSiblings: boolean
  fallbackViewportWidth: number
  fallbackViewportHeight: number
  fitRequest: SessionTreeFitRequest
  frameInteracting: boolean
  copy: ChatMarginsCopy
  onSelectNode: (item: PositionedTreeNode) => void
  onToggleBranch: (nodeId: string) => void
  onToggleFoldSiblings: () => void
  onRevealCurrentNode: () => boolean
}): React.JSX.Element {
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const worldRef = useRef<HTMLDivElement | null>(null)
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const panDragRef = useRef<{
    pointerId: number
    lastClientX: number
    lastClientY: number
  } | null>(null)
  const pulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [measuredSize, setMeasuredSize] = useState<{ width: number; height: number } | null>(null)
  const [toolbarClearancePx, setToolbarClearancePx] = useState(TREE_TOOLTIP_BOTTOM_CLEARANCE_PX)
  const [isPanning, setIsPanning] = useState(false)
  const [pulseNodeId, setPulseNodeId] = useState<string | null>(null)
  const tooltip = useSessionTreeTooltip(viewportRef)
  const [userCamera, setUserCamera] = useState<{
    key: string
    camera: SessionTreeCamera
    smooth: boolean
  } | null>(null)

  const viewWidth = measuredSize?.width ?? Math.max(200, fallbackViewportWidth)
  const viewHeight = measuredSize?.height ?? Math.max(160, fallbackViewportHeight)
  const cameraResetKey = `${fitRequest.seq}:${layout.direction}:${layout.rootId ?? ''}:${layout.currentNodeId}`

  const autoCamera = useMemo(() => {
    if (fitRequest.mode === 'focus') {
      return computeFocusNodeCamera(layout, layout.currentNodeId, viewWidth, viewHeight)
    }
    return computeFitTreeCamera(layout, viewWidth, viewHeight, {
      smartInitial: fitRequest.mode === 'smart'
    })
  }, [fitRequest.mode, layout, viewHeight, viewWidth])

  const targetCamera = userCamera?.key === cameraResetKey ? userCamera.camera : autoCamera
  const smoothCamera = userCamera?.key === cameraResetKey ? userCamera.smooth : fitRequest.smooth

  const {
    camera: activeCamera,
    cameraRef,
    smoothRef: smoothCameraRef,
    running,
    cancel
  } = useSessionTreeCameraMotion(targetCamera, smoothCamera && !isPanning && !frameInteracting)
  const cameraKeyRef = useRef(cameraResetKey)
  useLayoutEffect(() => {
    cameraKeyRef.current = cameraResetKey
  }, [cameraResetKey])

  useEffect(() => {
    const viewportEl = viewportRef.current
    if (!viewportEl || typeof ResizeObserver === 'undefined') {
      return
    }
    const updateSize = (): void => {
      const rect = viewportEl.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        const nextW = Math.round(rect.width)
        const nextH = Math.round(rect.height)
        setMeasuredSize((prev) =>
          prev?.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH }
        )
      }
      const toolbarRect = toolbarRef.current?.getBoundingClientRect()
      const nextClearance =
        toolbarRect && toolbarRect.height > 0
          ? Math.max(TREE_TOOLTIP_BOTTOM_CLEARANCE_PX, Math.ceil(toolbarRect.height) + 18)
          : TREE_TOOLTIP_BOTTOM_CLEARANCE_PX
      setToolbarClearancePx((prev) => (prev === nextClearance ? prev : nextClearance))
    }
    updateSize()
    const observer = new ResizeObserver(updateSize)
    observer.observe(viewportEl)
    if (toolbarRef.current) {
      observer.observe(toolbarRef.current)
    }
    return () => observer.disconnect()
  }, [])

  // Native non-passive wheel listener so cursor-anchored zoom blocks page scroll without passive errors.
  useEffect(() => {
    const viewportEl = viewportRef.current
    if (!viewportEl) {
      return
    }
    const handleWheel = (event: WheelEvent): void => {
      if (event.target instanceof Element && event.target.closest('[data-session-tree-tooltip]')) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      const rect = viewportEl.getBoundingClientRect()
      const fallbackCenterX = rect.left + (rect.width > 0 ? rect.width / 2 : 0)
      const fallbackCenterY = rect.top + (rect.height > 0 ? rect.height / 2 : 0)
      const clientX = Number.isFinite(event.clientX) ? event.clientX : fallbackCenterX
      const clientY = Number.isFinite(event.clientY) ? event.clientY : fallbackCenterY
      const cursorX = clientX - rect.left
      const cursorY = clientY - rect.top
      const factor = event.deltaY < 0 ? WHEEL_ZOOM_STEP : 1 / WHEEL_ZOOM_STEP
      cancel()
      const { camera: baseCamera, wasSmooth } = readLiveTreeWorldCamera(
        worldRef.current,
        smoothCameraRef,
        cameraRef,
        true
      )
      const nextCamera = zoomTreeCameraAtPoint(baseCamera, cursorX, cursorY, factor)
      if (nextCamera === baseCamera && !wasSmooth) {
        return
      }
      if (worldRef.current) {
        worldRef.current.style.transform = `translate(${nextCamera.x}px, ${nextCamera.y}px) scale(${nextCamera.scale})`
      }
      cameraRef.current = nextCamera
      setUserCamera({ key: cameraKeyRef.current, camera: nextCamera, smooth: false })
    }
    viewportEl.addEventListener('wheel', handleWheel, { passive: false })
    return () => viewportEl.removeEventListener('wheel', handleWheel)
  }, [cancel, cameraRef, smoothCameraRef])

  useEffect(() => {
    return () => {
      if (pulseTimerRef.current !== null) {
        clearTimeout(pulseTimerRef.current)
      }
    }
  }, [])

  const triggerPulse = (nodeId: string): void => {
    if (pulseTimerRef.current !== null) {
      clearTimeout(pulseTimerRef.current)
    }
    setPulseNodeId(nodeId)
    pulseTimerRef.current = setTimeout(() => {
      pulseTimerRef.current = null
      setPulseNodeId(null)
    }, 760)
  }

  const clearPanDrag = (pointerId: number): void => {
    if (panDragRef.current?.pointerId === pointerId) {
      panDragRef.current = null
      setIsPanning(false)
    }
  }

  const zoomAtCenter = (factor: number): void => {
    const baseCamera = running ? targetCamera : cameraRef.current
    const nextCamera = zoomTreeCameraAtPoint(baseCamera, viewWidth / 2, viewHeight / 2, factor)
    setUserCamera({ key: cameraResetKey, camera: nextCamera, smooth: true })
  }

  const handleFocusCurrent = (): void => {
    if (onRevealCurrentNode()) {
      triggerPulse(layout.currentNodeId)
      return
    }
    const baseCamera = cameraRef.current
    const nextCamera = computeFocusNodeCamera(layout, layout.currentNodeId, viewWidth, viewHeight, {
      currentScale: baseCamera.scale
    })
    setUserCamera({ key: cameraResetKey, camera: nextCamera, smooth: true })
    triggerPulse(layout.currentNodeId)
  }

  const handleFitView = (): void => {
    const nextCamera = computeFitTreeCamera(layout, viewWidth, viewHeight, { smartInitial: false })
    setUserCamera({ key: cameraResetKey, camera: nextCamera, smooth: true })
  }

  const svgWidth = Math.max(200, Math.ceil(layout.bounds.maxX + 48))
  const svgHeight = Math.max(200, Math.ceil(layout.bounds.maxY + 48))

  const gridSize = Math.max(10, Math.round(18 * activeCamera.scale))
  const viewportStyle: CSSProperties = {
    backgroundSize: `${gridSize}px ${gridSize}px`,
    backgroundPosition: `${Math.round(activeCamera.x % gridSize)}px ${Math.round(activeCamera.y % gridSize)}px`
  }

  return (
    <div
      ref={viewportRef}
      className={cn('orca-cm-tree-canvas', isPanning && 'is-panning')}
      style={viewportStyle}
      data-session-tree-canvas="true"
      onPointerDown={(event) => {
        if (event.button !== 0) {
          return
        }
        if (
          event.target instanceof Element &&
          (event.target.closest('.orca-cm-card-wrap') ||
            event.target.closest('.orca-cm-tree-bar') ||
            event.target.closest('[data-session-tree-tooltip]'))
        ) {
          return
        }
        event.preventDefault()
        tooltip.clearNow()
        cancel()
        const { camera: startCamera, wasSmooth } = readLiveTreeWorldCamera(
          worldRef.current,
          smoothCameraRef,
          cameraRef,
          true
        )
        panDragRef.current = {
          pointerId: event.pointerId,
          lastClientX: event.clientX,
          lastClientY: event.clientY
        }
        if (wasSmooth) {
          setUserCamera({ key: cameraResetKey, camera: startCamera, smooth: false })
        }
        setIsPanning(true)
        event.currentTarget.setPointerCapture?.(event.pointerId)
      }}
      onPointerMove={(event) => {
        const drag = panDragRef.current
        if (!drag || drag.pointerId !== event.pointerId) {
          return
        }
        const dx = event.clientX - drag.lastClientX
        const dy = event.clientY - drag.lastClientY
        if (dx === 0 && dy === 0) {
          return
        }
        drag.lastClientX = event.clientX
        drag.lastClientY = event.clientY
        const liveCam = cameraRef.current
        const nextCam: SessionTreeCamera = {
          x: liveCam.x + dx,
          y: liveCam.y + dy,
          scale: liveCam.scale
        }
        if (worldRef.current) {
          worldRef.current.style.transform = `translate(${nextCam.x}px, ${nextCam.y}px) scale(${nextCam.scale})`
        }
        cameraRef.current = nextCam
        setUserCamera({ key: cameraKeyRef.current, camera: nextCam, smooth: false })
      }}
      onPointerUp={(event) => clearPanDrag(event.pointerId)}
      onPointerCancel={(event) => clearPanDrag(event.pointerId)}
      onLostPointerCapture={(event) => clearPanDrag(event.pointerId)}
    >
      {truncated ? (
        <div className="orca-cm-tree-trunc" data-tree-truncated-badge="true" role="status">
          {copy.treeTruncatedHint}
        </div>
      ) : null}

      <div
        ref={worldRef}
        className={cn('orca-cm-tree-world', running && !isPanning && 'is-smooth')}
        data-tree-world="true"
        data-tree-direction={layout.direction}
        data-tree-scale={activeCamera.scale.toFixed(4)}
        data-tree-cam-x={activeCamera.x.toFixed(2)}
        data-tree-cam-y={activeCamera.y.toFixed(2)}
        style={{
          transform: `translate(${activeCamera.x}px, ${activeCamera.y}px) scale(${activeCamera.scale})`
        }}
      >
        <SessionTreeEdges edges={layout.edges} width={svgWidth} height={svgHeight} />

        <div className="orca-cm-tree-nodes">
          {layout.nodes.map((item) => (
            <SessionTreeNodeCard
              key={item.node.id}
              item={item}
              direction={layout.direction}
              isPulsing={pulseNodeId === item.node.id}
              copy={copy}
              onSelectNode={onSelectNode}
              onToggleBranch={(nodeId) => {
                tooltip.clearNow()
                onToggleBranch(nodeId)
              }}
              onHoverNode={tooltip.onHoverNode}
              onFocusNode={(focusedItem) => {
                const nextCam = computePanToRevealNode(
                  focusedItem,
                  activeCamera,
                  viewWidth,
                  viewHeight
                )
                const effectiveCam = nextCam === activeCamera ? activeCamera : nextCam
                if (nextCam !== activeCamera) {
                  setUserCamera({ key: cameraResetKey, camera: nextCam, smooth: true })
                }
                tooltip.onFocusCard(
                  focusedItem,
                  (focusedItem.x + focusedItem.width) * effectiveCam.scale + effectiveCam.x,
                  focusedItem.y * effectiveCam.scale + effectiveCam.y
                )
              }}
              onBlurNode={tooltip.onBlurCard}
              onKeyDownNode={tooltip.onCardKeyDown}
            />
          ))}
        </div>
      </div>

      {tooltip.inspected ? (
        <SessionTreeTooltip
          presence={tooltip.presence}
          tipRef={tooltip.tipRef}
          item={tooltip.inspected.item}
          anchorX={tooltip.inspected.anchorX}
          anchorY={tooltip.inspected.anchorY}
          viewportWidth={viewWidth}
          viewportHeight={viewHeight}
          bottomClearancePx={toolbarClearancePx}
          copy={copy}
          onMouseEnter={tooltip.onTipMouseEnter}
          onMouseLeave={tooltip.onTipMouseLeave}
          onBlur={tooltip.onTipBlur}
        />
      ) : null}

      <SessionTreeToolbar
        toolbarRef={toolbarRef}
        viewportWidth={viewWidth}
        scale={activeCamera.scale}
        hasCollapsedBranches={hasCollapsedBranches}
        canFoldSiblings={canFoldSiblings}
        copy={copy}
        onFocusCurrent={handleFocusCurrent}
        onFitView={handleFitView}
        onToggleFoldSiblings={onToggleFoldSiblings}
        onZoomOut={() => zoomAtCenter(1 / BUTTON_ZOOM_STEP)}
        onZoomIn={() => zoomAtCenter(BUTTON_ZOOM_STEP)}
      />
    </div>
  )
}
