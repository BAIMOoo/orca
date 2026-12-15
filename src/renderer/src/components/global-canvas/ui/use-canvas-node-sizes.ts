import type React from 'react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CANVAS_MIN_ZOOM } from './global-canvas-constants'
import type { CanvasHostHubModel, CanvasSessionCardModel } from './global-canvas-ui-types'
import type { CanvasNodeSize } from './global-canvas-viewport-math'

export type CanvasMeasuredSizes = {
  cards: Readonly<Record<string, CanvasNodeSize>>
  hubs: Readonly<Record<string, CanvasNodeSize>>
}

const EMPTY_MEASURED_SIZES: CanvasMeasuredSizes = { cards: {}, hubs: {} }

type CanvasMeasurements = { current: CanvasMeasuredSizes; detailed: CanvasMeasuredSizes }

function areSizeMapsEqual(
  left: Readonly<Record<string, CanvasNodeSize>>,
  right: Readonly<Record<string, CanvasNodeSize>>
): boolean {
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  if (leftKeys.length !== rightKeys.length) {
    return false
  }
  for (const key of leftKeys) {
    const a = left[key]
    const b = right[key]
    if (!a || !b || a.width !== b.width || a.height !== b.height) {
      return false
    }
  }
  return true
}

function updateMeasurements(
  previous: CanvasMeasurements,
  cards: CanvasMeasuredSizes['cards'],
  hubs: CanvasMeasuredSizes['hubs'],
  overview: boolean
): CanvasMeasurements {
  const same =
    areSizeMapsEqual(previous.current.cards, cards) && areSizeMapsEqual(previous.current.hubs, hubs)
  const current = same ? previous.current : { cards, hubs }
  const detailed = overview ? previous.detailed : current
  return current === previous.current && detailed === previous.detailed
    ? previous
    : { current, detailed }
}

export function measureElementWorldSize(
  element: HTMLElement,
  zoom: number,
  entry?: ResizeObserverEntry
): CanvasNodeSize | null {
  const borderBox = entry?.borderBoxSize
  const box = Array.isArray(borderBox) ? borderBox[0] : borderBox
  if (box && box.inlineSize > 0 && box.blockSize > 0) {
    return { width: Math.round(box.inlineSize), height: Math.round(box.blockSize) }
  }
  if (element.offsetWidth > 0 && element.offsetHeight > 0) {
    return { width: Math.round(element.offsetWidth), height: Math.round(element.offsetHeight) }
  }
  if (entry?.contentRect && entry.contentRect.width > 0 && entry.contentRect.height > 0) {
    return {
      width: Math.round(entry.contentRect.width),
      height: Math.round(entry.contentRect.height)
    }
  }
  const rect = element.getBoundingClientRect()
  if (rect.width > 0 && rect.height > 0) {
    const safeZoom = Math.max(CANVAS_MIN_ZOOM, zoom)
    return {
      width: Math.round(rect.width / safeZoom),
      height: Math.round(rect.height / safeZoom)
    }
  }
  return null
}

export function measureLiveCardWorldSize(
  worldEl: HTMLElement | null,
  rowKey: string,
  zoom: number
): CanvasNodeSize | null {
  if (!worldEl) {
    return null
  }
  for (const el of worldEl.querySelectorAll<HTMLElement>('[data-session-card]')) {
    if (el.getAttribute('data-session-card') === rowKey) {
      return measureElementWorldSize(el, zoom)
    }
  }
  return null
}

export function useCanvasNodeSizes(params: {
  worldRef: React.RefObject<HTMLDivElement | null>
  visibleCards: readonly CanvasSessionCardModel[]
  hubs: readonly CanvasHostHubModel[]
  overviewMode: boolean
  zoom: number
}): CanvasMeasurements {
  const { worldRef, visibleCards, hubs, overviewMode, zoom } = params
  const [sizes, setSizes] = useState<CanvasMeasurements>({
    current: EMPTY_MEASURED_SIZES,
    detailed: EMPTY_MEASURED_SIZES
  })
  const zoomRef = useRef(zoom)

  useLayoutEffect(() => {
    zoomRef.current = zoom
  }, [zoom])

  const cardSignature = useMemo(
    () =>
      visibleCards
        .map(
          (card) =>
            `${card.rowKey}:${card.title.length}:${Boolean(card.summaryPreview || card.subtitle)}:${Boolean(card.lastActivityAt)}:${card.contextUsagePercent ?? ''}:${card.customSize?.width ?? ''}x${card.customSize?.height ?? ''}`
        )
        .join('|'),
    [visibleCards]
  )

  const hubSignature = useMemo(
    () =>
      hubs
        .map((hub) => `${hub.hostId}:${hub.isOnline ? '1' : '0'}:${hub.resources?.status ?? ''}`)
        .join('|'),
    [hubs]
  )

  useLayoutEffect(() => {
    const worldEl = worldRef.current
    if (!worldEl) {
      return
    }

    const cardEls = worldEl.querySelectorAll<HTMLElement>('[data-session-card]')
    const hubEls = worldEl.querySelectorAll<HTMLElement>('[data-host-hub]')

    const nextCards: Record<string, CanvasNodeSize> = {}
    for (const el of cardEls) {
      const rowKey = el.getAttribute('data-session-card')
      if (!rowKey) {
        continue
      }
      const measured = measureElementWorldSize(el, zoomRef.current)
      if (measured) {
        nextCards[rowKey] = measured
      }
    }

    const nextHubs: Record<string, CanvasNodeSize> = {}
    for (const el of hubEls) {
      const hostId = el.getAttribute('data-host-hub')
      if (!hostId) {
        continue
      }
      const measured = measureElementWorldSize(el, zoomRef.current)
      if (measured) {
        nextHubs[hostId] = measured
      }
    }

    setSizes((prev) => updateMeasurements(prev, nextCards, nextHubs, overviewMode))

    if (typeof ResizeObserver === 'undefined') {
      return
    }

    const observer = new ResizeObserver((entries) => {
      const cardUpdates: Record<string, CanvasNodeSize> = {}
      const hubUpdates: Record<string, CanvasNodeSize> = {}
      let hasCardUpdate = false
      let hasHubUpdate = false

      for (const entry of entries) {
        const target = entry.target
        if (!(target instanceof HTMLElement)) {
          continue
        }
        const measured = measureElementWorldSize(target, zoomRef.current, entry)
        if (!measured) {
          continue
        }
        const rowKey = target.getAttribute('data-session-card')
        if (rowKey) {
          cardUpdates[rowKey] = measured
          hasCardUpdate = true
          continue
        }
        const hostId = target.getAttribute('data-host-hub')
        if (hostId) {
          hubUpdates[hostId] = measured
          hasHubUpdate = true
        }
      }

      if (!hasCardUpdate && !hasHubUpdate) {
        return
      }

      setSizes((prev) => {
        const { cards, hubs } = prev.current
        return updateMeasurements(
          prev,
          hasCardUpdate ? { ...cards, ...cardUpdates } : cards,
          hasHubUpdate ? { ...hubs, ...hubUpdates } : hubs,
          overviewMode
        )
      })
    })

    for (const el of cardEls) {
      observer.observe(el)
    }
    for (const el of hubEls) {
      observer.observe(el)
    }

    return () => {
      observer.disconnect()
    }
  }, [worldRef, cardSignature, hubSignature, overviewMode])

  return sizes
}
