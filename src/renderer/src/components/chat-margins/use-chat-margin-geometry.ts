import { useEffect, useState, type RefObject } from 'react'
import {
  computeChatMarginLayout,
  EMPTY_CHAT_MARGIN_GEOMETRY,
  escapeCssAttributeValue,
  measureActiveTabAnchorX,
  type ChatMarginGeometry,
  type ChatMarginMeasuredColumnBounds
} from './chat-margins-geometry'

function findTranscriptColumnElement(rootElement: HTMLElement): HTMLElement | null {
  const direct = rootElement.querySelector<HTMLElement>('[data-native-chat-transcript-column]')
  if (direct) {
    return direct
  }
  const scrollRoot = rootElement.querySelector<HTMLElement>('[data-native-chat-scroll]')
  const candidate = scrollRoot?.firstElementChild?.firstElementChild
  return candidate instanceof HTMLElement ? candidate : null
}

function readMeasuredGeometry(rootElement: HTMLElement): ChatMarginGeometry {
  const rootRect = rootElement.getBoundingClientRect()
  const computed = getComputedStyle(rootElement)
  const contentMaxWidthCss = computed.getPropertyValue('--chat-content-max-width')
  const rootFontSizePx = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  const headerEl = rootElement.querySelector<HTMLElement>('.pane-title-bar')
  const headerActionsEl = headerEl?.querySelector<HTMLElement>('.pane-title-actions') ?? null
  const headerTopicBadgeEl = headerEl?.querySelector<HTMLElement>('[data-bot-topic-badge]') ?? null
  const findBarEl = rootElement.querySelector<HTMLElement>(
    '[data-native-chat-find-bar], [role="search"]'
  )
  const railEl = rootElement.querySelector<HTMLElement>('[data-native-chat-rail]')
  const columnEl = findTranscriptColumnElement(rootElement)
  let measuredColumnBounds: ChatMarginMeasuredColumnBounds | null = null
  if (columnEl && rootRect.width > 0) {
    const colRect = columnEl.getBoundingClientRect()
    if (colRect.width > 0) {
      measuredColumnBounds = {
        left: colRect.left - rootRect.left,
        right: colRect.right - rootRect.left
      }
    }
  }
  let headerLeftInsetPx = 0
  if (headerTopicBadgeEl && rootRect.width > 0) {
    const badgeRect = headerTopicBadgeEl.getBoundingClientRect()
    if (badgeRect.width > 0) {
      headerLeftInsetPx = Math.max(0, badgeRect.right - rootRect.left) + 8
    }
  }
  let headerRightInsetPx = 0
  if (headerActionsEl && rootRect.width > 0) {
    const actionsRect = headerActionsEl.getBoundingClientRect()
    if (actionsRect.width > 0) {
      headerRightInsetPx = Math.max(0, rootRect.right - actionsRect.left) + 8
    }
  }
  return computeChatMarginLayout({
    containerWidth: rootRect.width,
    containerHeight: rootRect.height,
    contentMaxWidthCss,
    rootFontSizePx: Number.isFinite(rootFontSizePx) ? rootFontSizePx : 16,
    measuredColumnBounds,
    headerHeightPx: headerEl ? headerEl.getBoundingClientRect().height : 0,
    headerLeftInsetPx,
    headerRightInsetPx,
    findBarHeightPx: findBarEl ? findBarEl.getBoundingClientRect().height : 0,
    hasMessageRail: railEl !== null || rootRect.width >= 512
  })
}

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
    a.memoDockedTopPx === b.memoDockedTopPx &&
    a.memoMaxDockedHeightPx === b.memoMaxDockedHeightPx &&
    a.leftPillPlacement === b.leftPillPlacement &&
    a.leftPillLeftPx === b.leftPillLeftPx &&
    a.leftPillTopPx === b.leftPillTopPx &&
    a.rightPillPlacement === b.rightPillPlacement &&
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
    const rootElement = rootRef.current
    if (!rootElement || !isVisible) {
      return
    }
    let frameId: number | null = null

    const stripSelector = groupId
      ? `[data-tab-group-strip-id="${escapeCssAttributeValue(groupId)}"]`
      : null
    const stripElement = stripSelector ? document.querySelector<HTMLElement>(stripSelector) : null
    const scrollerElement =
      stripElement?.querySelector<HTMLElement>('[data-tab-strip-scroller]') ??
      document.querySelector<HTMLElement>('[data-tab-strip-scroller]')

    const measureNow = (): void => {
      frameId = null
      if (!rootElement.isConnected) {
        return
      }
      const next = readMeasuredGeometry(rootElement)
      setGeometry((prev) => (sameGeometry(prev, next) ? prev : next))
      const anchor = measureActiveTabAnchorX(rootElement, groupId, tabId, -1)
      setTabAnchorX((prev) => {
        const resolved = anchor >= 0 ? anchor : null
        return prev === resolved ? prev : resolved
      })
    }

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
    resizeObserver?.observe(rootElement)
    const columnEl = findTranscriptColumnElement(rootElement)
    if (columnEl) {
      resizeObserver?.observe(columnEl)
    }
    const headerEl = rootElement.querySelector<HTMLElement>('.pane-title-bar')
    if (headerEl) {
      resizeObserver?.observe(headerEl)
    }

    if (stripElement) {
      resizeObserver?.observe(stripElement)
      // Capture phase catches non-bubbling scroll events from `[data-tab-strip-scroller]` even across remounts.
      stripElement.addEventListener('scroll', schedule, { passive: true, capture: true })
    }
    if (scrollerElement) {
      resizeObserver?.observe(scrollerElement)
      scrollerElement.addEventListener('scroll', schedule, { passive: true })
    }
    measureNow()

    const rootMutationObserver =
      typeof MutationObserver !== 'undefined' ? new MutationObserver(schedule) : null
    rootMutationObserver?.observe(rootElement, {
      attributes: true,
      attributeFilter: ['style', 'class']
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
      rootMutationObserver?.disconnect()
      stripMutationObserver?.disconnect()
      scrollerElement?.removeEventListener('scroll', schedule)
      stripElement?.removeEventListener('scroll', schedule, { capture: true })
      window.removeEventListener('resize', schedule)
    }
  }, [rootRef, groupId, tabId, isVisible, contentMaxWidthToken])

  return { geometry, tabAnchorX }
}
