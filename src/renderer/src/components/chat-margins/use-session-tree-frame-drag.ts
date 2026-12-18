import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type RefObject
} from 'react'
import type { ChatMarginFloatingRect } from './chat-margins-prefs'
import {
  clampTreePanelRect,
  isBlockedExternalEscapeTarget,
  resizeTreePanelRect,
  type TreePanelResizeDirection
} from './chat-margins-tree-panel-geometry'

const HEADER_DRAG_THRESHOLD_PX = 4

type FrameInteractionBase = {
  pointerId: number
  startedInWideMode: boolean
  startX: number
  startY: number
  startRect: ChatMarginFloatingRect
  lastRect: ChatMarginFloatingRect | null
}

type FrameInteraction =
  | (FrameInteractionBase & { kind: 'move'; moved: boolean })
  | (FrameInteractionBase & { kind: 'resize'; direction: TreePanelResizeDirection })

export function useSessionTreeFrameDrag({
  rootRef,
  isWideMode,
  isOpen,
  resolvedRect,
  stageWidth,
  stageHeight,
  topInsetPx,
  maximized,
  onExitMaximized,
  onCommitRect
}: {
  rootRef?: RefObject<HTMLElement | null>
  isWideMode: boolean
  isOpen: boolean
  resolvedRect: ChatMarginFloatingRect
  stageWidth: number
  stageHeight: number
  topInsetPx: number
  maximized: boolean
  onExitMaximized: (startedInWideMode: boolean) => void
  onCommitRect: (rect: ChatMarginFloatingRect, startedInWideMode: boolean) => void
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
  const readStageBounds = (): { width: number; height: number } => {
    const rect = rootRef?.current?.getBoundingClientRect()
    return {
      width: Math.max(stageWidth, rect ? Math.round(rect.width) : 0),
      height: Math.max(stageHeight, rect ? Math.round(rect.height) : 0)
    }
  }

  const interactionRef = useRef<FrameInteraction | null>(null)
  const [liveDrag, setLiveDrag] = useState<{
    wideMode: boolean
    rect: ChatMarginFloatingRect | null
  } | null>(null)

  const activeDrag = isOpen && liveDrag && liveDrag.wideMode === isWideMode ? liveDrag : null
  const liveFrameRect = activeDrag?.rect ?? null
  const isInteracting = activeDrag !== null

  const resetInteraction = (): void => {
    interactionRef.current = null
    setLiveDrag(null)
  }

  useEffect(() => {
    interactionRef.current = null
    setLiveDrag((prev) => (prev === null ? prev : null))
    return () => {
      interactionRef.current = null
    }
  }, [isWideMode, isOpen])

  const onHeaderPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest('button'))) {
      return
    }
    event.preventDefault()
    interactionRef.current = {
      kind: 'move',
      pointerId: event.pointerId,
      startedInWideMode: isWideMode,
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
    if (interaction.startedInWideMode !== isWideMode) {
      resetInteraction()
      return
    }
    const dx = event.clientX - interaction.startX
    const dy = event.clientY - interaction.startY
    if (!interaction.moved && Math.hypot(dx, dy) < HEADER_DRAG_THRESHOLD_PX) {
      return
    }
    interaction.moved = true
    if (maximized) {
      onExitMaximized(interaction.startedInWideMode)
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
    setLiveDrag({ wideMode: interaction.startedInWideMode, rect: clamped })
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
      onExitMaximized(isWideMode)
    }
    interactionRef.current = {
      kind: 'resize',
      direction,
      pointerId: event.pointerId,
      startedInWideMode: isWideMode,
      startX: event.clientX,
      startY: event.clientY,
      startRect: resolvedRect,
      lastRect: null
    }
    setLiveDrag({ wideMode: isWideMode, rect: null })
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
    if (interaction.startedInWideMode !== isWideMode) {
      resetInteraction()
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
    setLiveDrag({ wideMode: interaction.startedInWideMode, rect: nextRect })
  }

  const onFramePointerFinish = (pointerId: number, commit: boolean): void => {
    const interaction = interactionRef.current
    if (!interaction || interaction.pointerId !== pointerId) {
      return
    }
    interactionRef.current = null
    setLiveDrag(null)
    if (commit && interaction.lastRect && interaction.startedInWideMode === isWideMode) {
      onCommitRect(interaction.lastRect, interaction.startedInWideMode)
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

const TREE_OWNED_SELECTOR =
  '[data-session-tree-panel], [data-session-tree-anchor], [data-session-tree-trigger]'

const asElement = (node: EventTarget | null): Element | null =>
  node instanceof Element ? node : node instanceof Node ? node.parentElement : null

const resolveOwnedChatRoot = (
  rootRef: RefObject<HTMLElement | null> | undefined,
  panelEl: HTMLElement | null,
  anchorEl: HTMLElement | null
): Element | null =>
  rootRef?.current
    ? (rootRef.current.closest('[data-native-chat-root]') ?? rootRef.current)
    : (panelEl?.closest('[data-native-chat-root]') ??
      anchorEl?.closest('[data-native-chat-root]') ??
      null)

/** Handles Escape (bubble-only, yielding to modals/menus/memo/inputs) and pane-scoped unpinned outside-click dismissal. */
export function useSessionTreeDismiss({
  rootRef,
  isVisible,
  effectiveOpen,
  effectivePinned,
  panelRef,
  anchorRef,
  closePanel
}: {
  rootRef?: RefObject<HTMLElement | null>
  isVisible: boolean
  effectiveOpen: boolean
  effectivePinned: boolean
  panelRef: RefObject<HTMLElement | null>
  anchorRef: RefObject<HTMLElement | null>
  closePanel: (restoreFocus: boolean) => void
}): void {
  const latestRef = useRef({ effectivePinned, closePanel })
  useLayoutEffect(() => {
    latestRef.current = { effectivePinned, closePanel }
  })

  useEffect(() => {
    if (!isVisible || !effectiveOpen) {
      return
    }
    const isForeignPane = (node: EventTarget | null): boolean => {
      const ownRoot = resolveOwnedChatRoot(rootRef, panelRef.current, anchorRef.current)
      const targetRoot = asElement(node)?.closest('[data-native-chat-root]') ?? null
      return Boolean(ownRoot && targetRoot && targetRoot !== ownRoot)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) {
        return
      }
      const target = event.target
      const active = document.activeElement
      const insidePanel =
        (target instanceof Node && Boolean(panelRef.current?.contains(target))) ||
        (active instanceof Node && Boolean(panelRef.current?.contains(active)))
      if (insidePanel) {
        event.preventDefault()
        event.stopPropagation()
        latestRef.current.closePanel(true)
        return
      }
      if (isForeignPane(target) || isForeignPane(active)) {
        return
      }
      if (isBlockedExternalEscapeTarget(target) || isBlockedExternalEscapeTarget(active)) {
        return
      }
      event.preventDefault()
      latestRef.current.closePanel(true)
    }
    const onPointerDown = (event: globalThis.PointerEvent): void => {
      if (latestRef.current.effectivePinned || !(event.target instanceof Node)) {
        return
      }
      if (panelRef.current?.contains(event.target) || anchorRef.current?.contains(event.target)) {
        return
      }
      if (asElement(event.target)?.closest(TREE_OWNED_SELECTOR) || isForeignPane(event.target)) {
        return
      }
      latestRef.current.closePanel(false)
    }
    window.addEventListener('keydown', onKeyDown, false)
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, false)
      window.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [anchorRef, effectiveOpen, isVisible, panelRef, rootRef])
}
