import { useCallback, useEffect, useRef, useState } from 'react'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import { isFloatingWorkspaceKeyTarget } from '@/components/floating-terminal/workspace/floating-workspace-terminal-actions'
import type { CanvasRadarPingState } from './GlobalCanvasWorldLayers'
import type {
  CanvasFocusJumpRequest,
  CanvasPoint,
  CanvasSessionCardModel
} from './global-canvas-ui-types'
import { resolveCardPosition, type CanvasNodeSize } from './global-canvas-viewport-math'

const RADAR_PING_DURATION_MS = 950

function isEditableElement(element: Element | null): element is HTMLElement {
  if (!element) {
    return false
  }
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    return true
  }
  return element instanceof HTMLElement && element.isContentEditable
}

export type UseCanvasBoardControllersParams = {
  visibleCards: readonly CanvasSessionCardModel[]
  cardPositions: Readonly<Record<string, CanvasPoint>>
  resolveTargetCardSize: (card: CanvasSessionCardModel) => CanvasNodeSize
  focusJumpRequest: CanvasFocusJumpRequest | null
  hasDetailHost: boolean
  hasQuickPeek: boolean
  focusRect: (
    position: CanvasPoint,
    size: CanvasNodeSize,
    options?: { avoidQuickPeek?: boolean }
  ) => void
  onConsumeFocusJump: (seq: number) => void
  onCloseDetailHost: () => void
  onCloseQuickPeek: () => void
  onCloseCanvas: () => void
}

export function useCanvasBoardControllers({
  visibleCards,
  cardPositions,
  resolveTargetCardSize,
  focusJumpRequest,
  hasDetailHost,
  hasQuickPeek,
  focusRect,
  onConsumeFocusJump,
  onCloseDetailHost,
  onCloseQuickPeek,
  onCloseCanvas
}: UseCanvasBoardControllersParams): {
  radarPing: CanvasRadarPingState | null
  triggerRadarPing: (rowKey: string, explicitToken?: string) => void
} {
  const [radarPing, setRadarPing] = useState<CanvasRadarPingState | null>(null)
  const lastConsumedFocusSeqRef = useRef<number | null>(null)
  const pingTimerRef = useRef<number | null>(null)
  const localPingSeqRef = useRef(0)

  const triggerRadarPing = useCallback((rowKey: string, explicitToken?: string) => {
    const token = explicitToken ?? `local:${(localPingSeqRef.current += 1)}`
    setRadarPing({ rowKey, token })
    if (pingTimerRef.current !== null) {
      window.clearTimeout(pingTimerRef.current)
    }
    pingTimerRef.current = window.setTimeout(() => {
      setRadarPing((cur) => (cur?.token === token ? null : cur))
      pingTimerRef.current = null
    }, RADAR_PING_DURATION_MS)
  }, [])

  useEffect(
    () => () => {
      if (pingTimerRef.current !== null) {
        window.clearTimeout(pingTimerRef.current)
      }
    },
    []
  )

  useEffect(() => {
    if (!focusJumpRequest || focusJumpRequest.seq === lastConsumedFocusSeqRef.current) {
      return
    }
    lastConsumedFocusSeqRef.current = focusJumpRequest.seq
    const targetRowKey = focusJumpRequest.rowKey
    const cardIndex = visibleCards.findIndex((entry) => entry.rowKey === targetRowKey)
    if (cardIndex !== -1) {
      const targetCard = visibleCards[cardIndex]!
      focusRect(
        resolveCardPosition(targetCard, cardPositions, cardIndex),
        resolveTargetCardSize(targetCard),
        { avoidQuickPeek: hasQuickPeek }
      )
      triggerRadarPing(targetRowKey, `focus:${focusJumpRequest.seq}`)
    }
    onConsumeFocusJump(focusJumpRequest.seq)
  }, [
    focusJumpRequest,
    visibleCards,
    cardPositions,
    resolveTargetCardSize,
    hasQuickPeek,
    focusRect,
    triggerRadarPing,
    onConsumeFocusJump
  ])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (
        event.key !== 'Escape' ||
        document.querySelector('[data-global-canvas-overlay][inert]') ||
        event.defaultPrevented ||
        isImeOwnedKeyboardEvent(event) ||
        isFloatingWorkspaceKeyTarget(event.target)
      ) {
        return
      }
      if (
        hasVisibleOverlay({ ignoreMatches: '[data-host-detail-popover]', ignoreDismissed: true })
      ) {
        return
      }
      const active = document.activeElement
      if (isEditableElement(active)) {
        if (active.dataset.imeComposing === 'true') {
          return
        }
        event.preventDefault()
        active.blur()
        return
      }
      if (document.querySelector('[data-slot="context-menu-content"][data-state="open"]')) {
        return
      }
      if (hasDetailHost) {
        event.preventDefault()
        onCloseDetailHost()
        return
      }
      if (hasQuickPeek) {
        event.preventDefault()
        onCloseQuickPeek()
        return
      }
      event.preventDefault()
      onCloseCanvas()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [hasDetailHost, hasQuickPeek, onCloseDetailHost, onCloseQuickPeek, onCloseCanvas])

  return { radarPing, triggerRadarPing }
}
