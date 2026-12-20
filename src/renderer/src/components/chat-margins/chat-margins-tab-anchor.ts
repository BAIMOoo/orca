export function escapeCssAttributeValue(value: string): string {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
    ? CSS.escape(value)
    : value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')
}

export function measureActiveTabAnchorX(
  rootElement: HTMLElement | null,
  groupId: string | undefined,
  tabId: string | undefined,
  fallbackX: number
): number {
  if (!rootElement || !tabId || typeof document === 'undefined') {
    return fallbackX
  }
  const escapedTab = escapeCssAttributeValue(tabId)
  const stripElement = groupId
    ? document.querySelector<HTMLElement>(
        `[data-tab-group-strip-id="${escapeCssAttributeValue(groupId)}"]`
      )
    : null
  const tabElement =
    stripElement?.querySelector<HTMLElement>(`[data-tab-id="${escapedTab}"]`) ??
    document.querySelector<HTMLElement>(`[data-tab-id="${escapedTab}"]`)
  if (!tabElement) {
    return fallbackX
  }
  const rootRect = rootElement.getBoundingClientRect()
  const tabRect = tabElement.getBoundingClientRect()
  if (rootRect.width <= 0 || tabRect.width <= 0) {
    return fallbackX
  }
  let centerClientX = tabRect.left + tabRect.width / 2
  const scrollerRect = tabElement
    .closest<HTMLElement>('[data-tab-strip-scroller]')
    ?.getBoundingClientRect()
  if (scrollerRect && scrollerRect.width > 0) {
    const pad = Math.min(8, scrollerRect.width / 2)
    centerClientX = Math.max(
      scrollerRect.left + pad,
      Math.min(scrollerRect.right - pad, centerClientX)
    )
  }
  const relativeX = Math.round(centerClientX - rootRect.left)
  return Math.max(8, Math.min(Math.max(8, Math.round(rootRect.width) - 8), relativeX))
}
