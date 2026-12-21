import {
  computeChatMarginLayout,
  type ChatMarginGeometry,
  type ChatMarginHeaderSpan,
  type ChatMarginMeasuredColumnBounds
} from './chat-margins-geometry'

const HEADER_CHROME_SELECTORS = [
  '[data-bot-topic-badge]',
  '[data-bot-home-banner], .bot-home-banner',
  '.pane-title-actions'
] as const

const TRANSCRIPT_SCROLL_SELECTOR = '[data-native-chat-scroll]'
const IN_FLOW_TOP_BANNER_SELECTOR = '.native-chat-worker-auto-close-banner'
const MARGINS_LAYER_SELECTOR = '[data-chat-margins-layer]'

const WATCHED_CHROME_SELECTOR = [
  '[data-native-chat-find-bar]',
  '.pane-title-bar',
  ...HEADER_CHROME_SELECTORS
].join(', ')

const WATCHED_NODE_SELECTOR = [
  WATCHED_CHROME_SELECTOR,
  IN_FLOW_TOP_BANNER_SELECTOR,
  TRANSCRIPT_SCROLL_SELECTOR
].join(', ')

const IGNORED_MUTATION_SUBTREE_SELECTOR = `${TRANSCRIPT_SCROLL_SELECTOR}, ${MARGINS_LAYER_SELECTOR}`

function nodeInvolvesWatchedChrome(node: Node): boolean {
  return (
    node instanceof Element &&
    !node.matches(MARGINS_LAYER_SELECTOR) &&
    (node.matches(WATCHED_NODE_SELECTOR) || node.querySelector(WATCHED_NODE_SELECTOR) !== null)
  )
}

export function hasWatchedChromeMutation(records: readonly MutationRecord[]): boolean {
  for (const record of records) {
    const targetEl = record.target instanceof Element ? record.target : record.target.parentElement
    if (
      !targetEl ||
      targetEl.closest(IGNORED_MUTATION_SUBTREE_SELECTOR) !== null ||
      // Ignore countdown text / progress bar updates inside the banner; only its mount/unmount or resize matters.
      targetEl.closest(IN_FLOW_TOP_BANNER_SELECTOR) !== null
    ) {
      continue
    }
    if (targetEl.closest(WATCHED_CHROME_SELECTOR) !== null) {
      return true
    }
    for (const node of record.addedNodes) {
      if (nodeInvolvesWatchedChrome(node)) {
        return true
      }
    }
    for (const node of record.removedNodes) {
      if (nodeInvolvesWatchedChrome(node)) {
        return true
      }
    }
  }
  return false
}

function findTranscriptColumnElement(
  rootElement: HTMLElement,
  scrollRoot?: HTMLElement | null
): HTMLElement | null {
  const direct = rootElement.querySelector<HTMLElement>('[data-native-chat-transcript-column]')
  if (direct) {
    return direct
  }
  const resolvedScroll =
    scrollRoot ?? rootElement.querySelector<HTMLElement>(TRANSCRIPT_SCROLL_SELECTOR)
  const candidate = resolvedScroll?.firstElementChild?.firstElementChild
  return candidate instanceof HTMLElement ? candidate : null
}

export function syncChatMarginObservers(args: {
  rootElement: HTMLElement
  stripElement: HTMLElement | null
  scrollerElement: HTMLElement | null
  resizeObserver: ResizeObserver | null
  headerMutationObserver: MutationObserver | null
  observedResizeTargets: Set<Element>
  observedHeaderEl: HTMLElement | null
}): HTMLElement | null {
  const {
    rootElement,
    stripElement,
    scrollerElement,
    resizeObserver,
    headerMutationObserver,
    observedResizeTargets
  } = args
  let nextObservedHeaderEl = args.observedHeaderEl
  const headerEl = rootElement.querySelector<HTMLElement>('.pane-title-bar')
  if (headerMutationObserver && headerEl !== nextObservedHeaderEl) {
    headerMutationObserver.disconnect()
    nextObservedHeaderEl = headerEl
    if (headerEl) {
      headerMutationObserver.observe(headerEl, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style']
      })
    }
  }
  if (!resizeObserver) {
    return nextObservedHeaderEl
  }
  const nextTargets = new Set<Element>([rootElement])
  const transcriptScrollEl = rootElement.querySelector<HTMLElement>(TRANSCRIPT_SCROLL_SELECTOR)
  if (transcriptScrollEl) {
    nextTargets.add(transcriptScrollEl)
  }
  const columnEl = findTranscriptColumnElement(rootElement, transcriptScrollEl)
  if (columnEl) {
    nextTargets.add(columnEl)
  }
  if (headerEl) {
    nextTargets.add(headerEl)
    for (const childSelector of HEADER_CHROME_SELECTORS) {
      const headerChild = headerEl.querySelector<HTMLElement>(childSelector)
      if (headerChild) {
        nextTargets.add(headerChild)
      }
    }
  }
  const findBarEl = rootElement.querySelector<HTMLElement>('[data-native-chat-find-bar]')
  if (findBarEl) {
    nextTargets.add(findBarEl)
  }
  const inFlowBannerEl = rootElement.querySelector<HTMLElement>(IN_FLOW_TOP_BANNER_SELECTOR)
  if (inFlowBannerEl) {
    nextTargets.add(inFlowBannerEl)
  }
  if (stripElement) {
    nextTargets.add(stripElement)
  }
  if (scrollerElement) {
    nextTargets.add(scrollerElement)
  }
  for (const prev of observedResizeTargets) {
    if (!nextTargets.has(prev)) {
      resizeObserver.unobserve(prev)
      observedResizeTargets.delete(prev)
    }
  }
  for (const target of nextTargets) {
    if (!observedResizeTargets.has(target)) {
      resizeObserver.observe(target)
      observedResizeTargets.add(target)
    }
  }
  return nextObservedHeaderEl
}

export function readMeasuredChatMarginGeometry(rootElement: HTMLElement): ChatMarginGeometry {
  const rootRect = rootElement.getBoundingClientRect()
  const computed = getComputedStyle(rootElement)
  const contentMaxWidthCss = computed.getPropertyValue('--chat-content-max-width')
  const rootFontSizePx = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  const headerEl = rootElement.querySelector<HTMLElement>('.pane-title-bar')
  const headerActionsEl = headerEl?.querySelector<HTMLElement>('.pane-title-actions') ?? null
  const headerTopicBadgeEl = headerEl?.querySelector<HTMLElement>('[data-bot-topic-badge]') ?? null
  const headerHomeBannerEl =
    headerEl?.querySelector<HTMLElement>('[data-bot-home-banner], .bot-home-banner') ?? null
  const findBarEl = rootElement.querySelector<HTMLElement>('[data-native-chat-find-bar]')
  const railEl = rootElement.querySelector<HTMLElement>('[data-native-chat-rail]')
  const transcriptScrollEl = rootElement.querySelector<HTMLElement>(TRANSCRIPT_SCROLL_SELECTOR)
  const columnEl = findTranscriptColumnElement(rootElement, transcriptScrollEl)
  let inFlowTopPx = 0
  if (transcriptScrollEl && rootRect.width > 0 && rootRect.height > 0) {
    const scrollRect = transcriptScrollEl.getBoundingClientRect()
    if (scrollRect.width > 0 && scrollRect.height > 0) {
      inFlowTopPx = Math.max(0, Math.ceil(scrollRect.top - rootRect.top))
    }
  }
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
  let headerLeftOccupiedEndPx = 0
  let headerLeftBadgeBottomPx = 0
  if (headerTopicBadgeEl && rootRect.width > 0) {
    const badgeRect = headerTopicBadgeEl.getBoundingClientRect()
    if (badgeRect.width > 0 && badgeRect.height > 0) {
      headerLeftOccupiedEndPx = Math.max(
        0,
        Math.min(rootRect.width, badgeRect.right - rootRect.left)
      )
      headerLeftBadgeBottomPx = Math.max(0, badgeRect.bottom - rootRect.top)
    }
  }
  let headerCenterBannerBounds: ChatMarginHeaderSpan | null = null
  let headerCenterBannerBottomPx = 0
  if (headerHomeBannerEl && rootRect.width > 0) {
    const bannerRect = headerHomeBannerEl.getBoundingClientRect()
    if (bannerRect.width > 0 && bannerRect.height > 0) {
      const left = Math.max(0, bannerRect.left - rootRect.left)
      const right = Math.min(rootRect.width, bannerRect.right - rootRect.left)
      if (right > left) {
        headerCenterBannerBounds = { left, right }
      }
      headerCenterBannerBottomPx = Math.max(0, bannerRect.bottom - rootRect.top)
    }
  }
  let headerRightOccupiedStartPx: number | undefined
  if (headerActionsEl && rootRect.width > 0) {
    const actionsRect = headerActionsEl.getBoundingClientRect()
    if (actionsRect.width > 0 && actionsRect.height > 0) {
      headerRightOccupiedStartPx = Math.max(
        0,
        Math.min(rootRect.width, actionsRect.left - rootRect.left)
      )
    }
  }
  let findBarHeightPx = 0
  let findBarBottomPx = 0
  let findBarLeftPx: number | undefined
  if (findBarEl && rootRect.width > 0) {
    const findRect = findBarEl.getBoundingClientRect()
    if (findRect.width > 0 && findRect.height > 0) {
      findBarHeightPx = findRect.height
      findBarBottomPx = Math.max(0, findRect.bottom - rootRect.top)
      findBarLeftPx = Math.max(0, Math.min(rootRect.width, findRect.left - rootRect.left))
    }
  }
  return computeChatMarginLayout({
    containerWidth: rootRect.width,
    containerHeight: rootRect.height,
    contentMaxWidthCss,
    rootFontSizePx: Number.isFinite(rootFontSizePx) ? rootFontSizePx : 16,
    measuredColumnBounds,
    headerHeightPx: headerEl ? headerEl.getBoundingClientRect().height : 0,
    headerLeftOccupiedEndPx,
    headerLeftBadgeBottomPx,
    headerCenterBannerBounds,
    headerCenterBannerBottomPx,
    headerRightOccupiedStartPx,
    findBarHeightPx,
    findBarBottomPx,
    findBarLeftPx,
    inFlowTopPx,
    hasMessageRail: railEl !== null || rootRect.width >= 512
  })
}
