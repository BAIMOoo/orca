import {
  useEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject
} from 'react'
import { useForkPresence } from '@/components/fork-motion/use-fork-presence'
import type { PositionedTreeNode } from './chat-margins-tree-layout'
import { scrollTreeTooltipByKey } from './SessionTreeCanvasChrome'

const TOOLTIP_HIDE_DELAY_MS = 160

export function useSessionTreeTooltip(viewportRef: RefObject<HTMLDivElement | null>) {
  const tipRef = useRef<HTMLDivElement | null>(null)
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const tipHoveredRef = useRef(false)
  const [inspected, setInspected] = useState<{
    item: PositionedTreeNode
    anchorX: number
    anchorY: number
  } | null>(null)

  const presence = useForkPresence(inspected !== null)
  const [last, setLast] = useState(inspected)
  if ((inspected !== null || !presence.present) && inspected !== last) {
    setLast(inspected)
  }
  const cancelHide = (): void => {
    if (hideTimerRef.current !== null) {
      clearTimeout(hideTimerRef.current)
      hideTimerRef.current = null
    }
  }
  const clearNow = (): void => {
    cancelHide()
    tipHoveredRef.current = false
    setInspected(null)
  }
  const inTip = (node: EventTarget | null): boolean =>
    node instanceof Node && Boolean(tipRef.current?.contains(node))
  const isCardOrTip = (node: EventTarget | null): boolean =>
    inTip(node) || (node instanceof Element && node.closest('[data-tree-node-id]') !== null)
  const scheduleHide = (): void => {
    cancelHide()
    hideTimerRef.current = setTimeout(() => {
      hideTimerRef.current = null
      if (!tipHoveredRef.current && !inTip(document.activeElement)) {
        setInspected(null)
      }
    }, TOOLTIP_HIDE_DELAY_MS)
  }

  useEffect(() => cancelHide, [])

  return {
    tipRef,
    inspected: presence.present ? (inspected ?? last) : null,
    presence,
    clearNow,
    onHoverNode: (event: MouseEvent<HTMLDivElement> | null, item: PositionedTreeNode | null) => {
      if (!item) {
        if (inTip(event?.relatedTarget ?? null)) {
          cancelHide()
          return
        }
        scheduleHide()
        return
      }
      cancelHide()
      const rect = viewportRef.current?.getBoundingClientRect()
      setInspected({
        item,
        anchorX: event ? (rect ? event.clientX - rect.left : event.clientX) : 0,
        anchorY: event ? (rect ? event.clientY - rect.top : event.clientY) : 0
      })
    },
    onFocusCard: (item: PositionedTreeNode, anchorX: number, anchorY: number) => {
      cancelHide()
      setInspected((prev) =>
        prev?.item.node.id === item.node.id ? { ...prev, item } : { item, anchorX, anchorY }
      )
    },
    onBlurCard: (event: FocusEvent<HTMLDivElement>) => {
      if (inTip(event.relatedTarget)) {
        cancelHide()
        return
      }
      if (!tipHoveredRef.current) {
        clearNow()
      }
    },
    onCardKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      if (inspected && scrollTreeTooltipByKey(tipRef.current, event.key)) {
        event.preventDefault()
        event.stopPropagation()
      }
    },
    onTipMouseEnter: () => {
      tipHoveredRef.current = true
      cancelHide()
    },
    onTipMouseLeave: (event: MouseEvent<HTMLDivElement>) => {
      tipHoveredRef.current = false
      if (!isCardOrTip(event.relatedTarget)) {
        scheduleHide()
      }
    },
    onTipBlur: (event: FocusEvent<HTMLDivElement>) => {
      if (!isCardOrTip(event.relatedTarget) && !tipHoveredRef.current) {
        clearNow()
      }
    }
  }
}
