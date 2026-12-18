import { useRef, useState, type PointerEvent, type RefObject } from 'react'
import type { ChatMarginFloatingRect } from './chat-margins-prefs'
import {
  clampTreePanelRect,
  resizeTreePanelRect,
  type TreePanelResizeDirection
} from './chat-margins-tree-panel-geometry'

const HEADER_DRAG_THRESHOLD_PX = 4

type FrameInteraction =
  | {
      kind: 'move'
      pointerId: number
      startX: number
      startY: number
      startRect: ChatMarginFloatingRect
      moved: boolean
      lastRect: ChatMarginFloatingRect | null
    }
  | {
      kind: 'resize'
      direction: TreePanelResizeDirection
      pointerId: number
      startX: number
      startY: number
      startRect: ChatMarginFloatingRect
      lastRect: ChatMarginFloatingRect | null
    }

export function useSessionTreeFrameDrag(args: {
  rootRef?: RefObject<HTMLElement | null>
  resolvedRect: ChatMarginFloatingRect
  stageWidth: number
  stageHeight: number
  topInsetPx: number
  maximized: boolean
  onExitMaximized: () => void
  onCommitRect: (rect: ChatMarginFloatingRect) => void
}): {
  liveFrameRect: ChatMarginFloatingRect | null
  isInteracting: boolean
  resetInteraction: () => void
  onHeaderPointerDown: (event: PointerEvent<HTMLDivElement>) => void
  onHeaderPointerMove: (event: PointerEvent<HTMLDivElement>) => void
  onResizePointerDown: (
    direction: TreePanelResizeDirection,
    event: PointerEvent<HTMLDivElement>
  ) => void
  onResizePointerMove: (event: PointerEvent<HTMLDivElement>) => void
  onFramePointerFinish: (pointerId: number, commit: boolean) => void
} {
  const {
    rootRef,
    resolvedRect,
    stageWidth,
    stageHeight,
    topInsetPx,
    maximized,
    onExitMaximized,
    onCommitRect
  } = args

  const readStageBounds = (): { width: number; height: number } => {
    const rect = rootRef?.current?.getBoundingClientRect()
    return {
      width: Math.max(stageWidth, rect ? Math.round(rect.width) : 0),
      height: Math.max(stageHeight, rect ? Math.round(rect.height) : 0)
    }
  }

  const interactionRef = useRef<FrameInteraction | null>(null)
  const [liveFrameRect, setLiveFrameRect] = useState<ChatMarginFloatingRect | null>(null)
  const [isInteracting, setIsInteracting] = useState(false)

  const resetInteraction = (): void => {
    interactionRef.current = null
    setLiveFrameRect(null)
    setIsInteracting(false)
  }

  const onHeaderPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest('button'))) {
      return
    }
    event.preventDefault()
    interactionRef.current = {
      kind: 'move',
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startRect: resolvedRect,
      moved: false,
      lastRect: null
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  const onHeaderPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const interaction = interactionRef.current
    if (!interaction || interaction.kind !== 'move' || interaction.pointerId !== event.pointerId) {
      return
    }
    const dx = event.clientX - interaction.startX
    const dy = event.clientY - interaction.startY
    if (!interaction.moved && Math.hypot(dx, dy) < HEADER_DRAG_THRESHOLD_PX) {
      return
    }
    interaction.moved = true
    if (maximized) {
      onExitMaximized()
    }
    const stage = readStageBounds()
    const clamped = clampTreePanelRect(
      {
        ...interaction.startRect,
        left: interaction.startRect.left + dx,
        top: interaction.startRect.top + dy
      },
      stage.width,
      stage.height,
      topInsetPx
    )
    interaction.lastRect = clamped
    setIsInteracting(true)
    setLiveFrameRect(clamped)
  }

  const onResizePointerDown = (
    direction: TreePanelResizeDirection,
    event: PointerEvent<HTMLDivElement>
  ): void => {
    if (event.button !== 0) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    if (maximized) {
      onExitMaximized()
    }
    interactionRef.current = {
      kind: 'resize',
      direction,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startRect: resolvedRect,
      lastRect: null
    }
    setIsInteracting(true)
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  const onResizePointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const interaction = interactionRef.current
    if (
      !interaction ||
      interaction.kind !== 'resize' ||
      interaction.pointerId !== event.pointerId
    ) {
      return
    }
    const stage = readStageBounds()
    const nextRect = resizeTreePanelRect({
      startRect: interaction.startRect,
      direction: interaction.direction,
      dx: event.clientX - interaction.startX,
      dy: event.clientY - interaction.startY,
      containerWidth: stage.width,
      containerHeight: stage.height,
      topInsetPx
    })
    interaction.lastRect = nextRect
    setLiveFrameRect(nextRect)
  }

  const onFramePointerFinish = (pointerId: number, commit: boolean): void => {
    const interaction = interactionRef.current
    if (!interaction || interaction.pointerId !== pointerId) {
      return
    }
    interactionRef.current = null
    setIsInteracting(false)
    setLiveFrameRect(null)
    if (commit && interaction.lastRect) {
      onCommitRect(interaction.lastRect)
    }
  }

  return {
    liveFrameRect,
    isInteracting,
    resetInteraction,
    onHeaderPointerDown,
    onHeaderPointerMove,
    onResizePointerDown,
    onResizePointerMove,
    onFramePointerFinish
  }
}
