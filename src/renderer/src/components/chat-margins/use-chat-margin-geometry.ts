import { useEffect, useState, type RefObject } from 'react'
import {
  hasWatchedChromeMutation,
  readMeasuredChatMarginGeometry,
  syncChatMarginObservers
} from './chat-margins-dom-measure'
import { EMPTY_CHAT_MARGIN_GEOMETRY, type ChatMarginGeometry } from './chat-margins-geometry'
import { escapeCssAttributeValue, measureActiveTabAnchorX } from './chat-margins-tab-anchor'

export { readMeasuredChatMarginGeometry } from './chat-margins-dom-measure'

function sameGeometry(a: ChatMarginGeometry, b: ChatMarginGeometry): boolean {
  return (
    a.containerWidth === b.containerWidth &&
    a.containerHeight === b.containerHeight &&
    a.leftMarginPx === b.leftMarginPx &&
    a.rightMarginPx === b.rightMarginPx &&
    a.canDockLeft === b.canDockLeft &&
    a.canDockRight === b.canDockRight &&
    a.leftZoneWidth === b.leftZoneWidth &&
    a.rightRailOffsetPx === b.rightRailOffsetPx &&
    a.rightMemoWidth === b.rightMemoWidth &&
    a.topInsetPx === b.topInsetPx &&
    a.treeDockedTopPx === b.treeDockedTopPx &&
    a.memoDockedTopPx === b.memoDockedTopPx &&
    a.memoMaxDockedHeightPx === b.memoMaxDockedHeightPx &&
    a.leftPillPlacement === b.leftPillPlacement &&
    a.leftPillCompact === b.leftPillCompact &&
    a.leftPillWidthPx === b.leftPillWidthPx &&
    a.leftPillLeftPx === b.leftPillLeftPx &&
    a.leftPillTopPx === b.leftPillTopPx &&
    a.rightPillPlacement === b.rightPillPlacement &&
    a.rightPillCompact === b.rightPillCompact &&
    a.rightPillWidthPx === b.rightPillWidthPx &&
    a.rightPillRightPx === b.rightPillRightPx &&
    a.rightPillTopPx === b.rightPillTopPx
  )
}

export function useChatMarginGeometry(args: {
  rootRef: RefObject<HTMLElement | null>
  groupId: string | undefined
  tabId: string
  isVisible: boolean
  contentMaxWidthToken?: string
}): { geometry: ChatMarginGeometry; tabAnchorX: number | null } {
  const { rootRef, groupId, tabId, isVisible, contentMaxWidthToken } = args
  const [geometry, setGeometry] = useState<ChatMarginGeometry>(EMPTY_CHAT_MARGIN_GEOMETRY)
  const [tabAnchorX, setTabAnchorX] = useState<number | null>(null)

  useEffect(() => {
    const maybeRoot = rootRef.current
    if (!maybeRoot || !isVisible) {
      return
    }
    const rootElement: HTMLElement = maybeRoot
    let frameId: number | null = null

    const stripSelector = groupId
      ? `[data-tab-group-strip-id="${escapeCssAttributeValue(groupId)}"]`
      : null
    const stripElement = stripSelector ? document.querySelector<HTMLElement>(stripSelector) : null
    const scrollerElement =
      stripElement?.querySelector<HTMLElement>('[data-tab-strip-scroller]') ??
      document.querySelector<HTMLElement>('[data-tab-strip-scroller]')

    const observedResizeTargets = new Set<Element>()
    let observedHeaderEl: HTMLElement | null = null

    const schedule = (): void => {
      if (typeof requestAnimationFrame === 'undefined') {
        measureNow()
        return
      }
      if (frameId !== null) {
        return
      }
      frameId = requestAnimationFrame(measureNow)
    }

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null
    const headerMutationObserver =
      typeof MutationObserver !== 'undefined' ? new MutationObserver(schedule) : null

    const measureNow = (): void => {
      frameId = null
      if (!rootElement.isConnected) {
        return
      }
      observedHeaderEl = syncChatMarginObservers({
        rootElement,
        stripElement,
        scrollerElement,
        resizeObserver,
        headerMutationObserver,
        observedResizeTargets,
        observedHeaderEl
      })
      const next = readMeasuredChatMarginGeometry(rootElement)
      setGeometry((prev) => (sameGeometry(prev, next) ? prev : next))
      const anchor = measureActiveTabAnchorX(rootElement, groupId, tabId, -1)
      setTabAnchorX((prev) => {
        const resolved = anchor >= 0 ? anchor : null
        return prev === resolved ? prev : resolved
      })
    }

    if (stripElement) {
      // Capture phase catches non-bubbling scroll events from `[data-tab-strip-scroller]` even across remounts.
      stripElement.addEventListener('scroll', schedule, { passive: true, capture: true })
    }
    if (scrollerElement) {
      scrollerElement.addEventListener('scroll', schedule, { passive: true })
    }
    measureNow()

    const rootAttrObserver =
      typeof MutationObserver !== 'undefined' ? new MutationObserver(schedule) : null
    rootAttrObserver?.observe(rootElement, {
      attributes: true,
      attributeFilter: ['style', 'class']
    })

    const rootTreeObserver =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver((records) => {
            if (hasWatchedChromeMutation(records)) {
              schedule()
            }
          })
        : null
    rootTreeObserver?.observe(rootElement, {
      childList: true,
      subtree: true
    })

    const stripMutationObserver =
      stripElement && typeof MutationObserver !== 'undefined'
        ? new MutationObserver(schedule)
        : null
    stripMutationObserver?.observe(stripElement!, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-tab-id', 'class', 'style']
    })

    window.addEventListener('resize', schedule)
    return () => {
      if (frameId !== null && typeof cancelAnimationFrame !== 'undefined') {
        cancelAnimationFrame(frameId)
      }
      resizeObserver?.disconnect()
      observedResizeTargets.clear()
      rootAttrObserver?.disconnect()
      rootTreeObserver?.disconnect()
      stripMutationObserver?.disconnect()
      headerMutationObserver?.disconnect()
      scrollerElement?.removeEventListener('scroll', schedule)
      stripElement?.removeEventListener('scroll', schedule, { capture: true })
      window.removeEventListener('resize', schedule)
    }
  }, [rootRef, groupId, tabId, isVisible, contentMaxWidthToken])

  return { geometry, tabAnchorX }
}
