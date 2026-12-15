import { useEffect, useState, type RefObject } from 'react'
import {
  computeChatMarginLayout,
  EMPTY_CHAT_MARGIN_GEOMETRY,
  escapeCssAttributeValue,
  measureActiveTabAnchorX,
  type ChatMarginGeometry,
  type ChatMarginMeasuredColumnBounds
} from './chat-margins-geometry'

function readMeasuredGeometry(rootElement: HTMLElement): ChatMarginGeometry {
  const rootRect = rootElement.getBoundingClientRect()
  const computed = getComputedStyle(rootElement)
  const contentMaxWidthCss = computed.getPropertyValue('--chat-content-max-width')
  const rootFontSizePx = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  const headerEl = rootElement.querySelector<HTMLElement>('.pane-title-bar')
  const findBarEl = rootElement.querySelector<HTMLElement>(
    '[data-native-chat-find-bar], [role="search"]'
  )
  const railEl = rootElement.querySelector<HTMLElement>('[data-native-chat-rail]')
  const scrollRoot = rootElement.querySelector<HTMLElement>('[data-native-chat-scroll]')
  const candidate = scrollRoot?.firstElementChild?.firstElementChild
  const columnEl = candidate instanceof HTMLElement ? candidate : null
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
  return computeChatMarginLayout({
    containerWidth: rootRect.width,
    containerHeight: rootRect.height,
    contentMaxWidthCss,
    rootFontSizePx: Number.isFinite(rootFontSizePx) ? rootFontSizePx : 16,
    measuredColumnBounds,
    headerHeightPx: headerEl ? headerEl.getBoundingClientRect().height : 0,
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
    a.memoMaxDockedHeightPx === b.memoMaxDockedHeightPx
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

    measureNow()
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null
    resizeObserver?.observe(rootElement)
    const stripSelector = groupId
      ? `[data-tab-group-strip-id="${escapeCssAttributeValue(groupId)}"]`
      : null
    const stripElement = stripSelector ? document.querySelector<HTMLElement>(stripSelector) : null
    if (stripElement) {
      resizeObserver?.observe(stripElement)
      stripElement.addEventListener('scroll', schedule, { passive: true })
    }
    const mutationObserver =
      typeof MutationObserver !== 'undefined' ? new MutationObserver(schedule) : null
    mutationObserver?.observe(rootElement, {
      attributes: true,
      attributeFilter: ['style', 'class']
    })
    window.addEventListener('resize', schedule)
    return () => {
      if (frameId !== null && typeof cancelAnimationFrame !== 'undefined') {
        cancelAnimationFrame(frameId)
      }
      resizeObserver?.disconnect()
      mutationObserver?.disconnect()
      stripElement?.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [rootRef, groupId, tabId, isVisible, contentMaxWidthToken])

  return { geometry, tabAnchorX }
}
