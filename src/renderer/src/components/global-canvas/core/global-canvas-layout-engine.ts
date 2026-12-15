import type {
  CanvasHostHubModel,
  CanvasSessionCardModel,
  GlobalCanvasGroupingMode,
  GlobalCanvasScopeFilter
} from '../../../../../shared/global-canvas/global-canvas-types'
import {
  MAX_LAYOUT_KEYS,
  validCanvasLayoutKey,
  type CanvasModeLayout,
  type CanvasPoint
} from './global-canvas-layout-codec'

const DAY_MS = 86_400_000
const CARD_PITCH = 122
const GROUP_PITCH = 320
const HEADER_HEIGHT = 130
const HOST_COLUMN_GAP = 20

export type CanvasHostColumnSizes = {
  cards: Readonly<Record<string, { height: number }>>
  hubs: Readonly<Record<string, { height: number }>>
}

export function isCanvasCardInScope(
  card: CanvasSessionCardModel,
  scope: GlobalCanvasScopeFilter,
  now: number
): boolean {
  if (card.visualState === 'settled') {
    return scope === 'with_settled'
  }
  return (
    card.visualState !== 'idle' ||
    card.isProtectedViewed === true ||
    (card.lastActivityAt !== null &&
      now - card.lastActivityAt <= (scope === 'active' ? 1 : 7) * DAY_MS)
  )
}

export function canvasLayoutGroupKey(
  card: CanvasSessionCardModel,
  mode: GlobalCanvasGroupingMode
): string {
  return mode === 'host' ? card.hostId : JSON.stringify([card.groupKind, card.groupKey])
}

export function registerCanvasSlots(
  layout: CanvasModeLayout,
  mode: GlobalCanvasGroupingMode,
  cards: readonly CanvasSessionCardModel[],
  hosts: readonly Pick<CanvasHostHubModel, 'hostId'>[] = []
): CanvasModeLayout {
  const slots = new Map<string, CanvasModeLayout['slots'][string]>()
  const groups = new Map<string, number>()
  const nextSlot = new Map<string, number>()
  let nextGroup = 0
  for (const [key, order] of Object.entries(layout.groupOrders)) {
    nextGroup = Math.max(nextGroup, order + 1)
    groups.set(key, order)
  }
  for (const slot of Object.values(layout.slots)) {
    nextSlot.set(slot.groupKey, Math.max(nextSlot.get(slot.groupKey) ?? 0, slot.slotOrder + 1))
  }
  const registerGroup = (key: string): void => {
    if (!groups.has(key) && groups.size < MAX_LAYOUT_KEYS && validCanvasLayoutKey(key)) {
      groups.set(key, nextGroup++)
    }
  }
  if (mode === 'host') {
    for (const id of hosts.map(({ hostId }) => hostId).sort()) {
      registerGroup(id)
    }
  }
  const sorted = [...cards].sort((a, b) => (a.rowKey < b.rowKey ? -1 : Number(a.rowKey > b.rowKey)))
  const existingCount = Object.keys(layout.slots).length
  for (const card of sorted) {
    const groupKey = canvasLayoutGroupKey(card, mode)
    const prev = Object.hasOwn(layout.slots, card.rowKey) ? layout.slots[card.rowKey] : undefined
    if (
      prev?.groupKey === groupKey ||
      slots.has(card.rowKey) ||
      !validCanvasLayoutKey(card.rowKey)
    ) {
      continue
    }
    registerGroup(groupKey)
    if (!groups.has(groupKey) || (!prev && existingCount + slots.size >= MAX_LAYOUT_KEYS)) {
      continue
    }
    const slotOrder = nextSlot.get(groupKey) ?? 0
    nextSlot.set(groupKey, slotOrder + 1)
    slots.set(card.rowKey, { groupKey, slotOrder })
  }
  if (slots.size === 0 && groups.size === Object.keys(layout.groupOrders).length) {
    return layout
  }
  return {
    ...layout,
    slots: { ...layout.slots, ...Object.fromEntries(slots) },
    groupOrders: Object.fromEntries(groups)
  }
}

function own<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined
}

export function getCanvasHostPosition(layout: CanvasModeLayout, hostId: string): CanvasPoint {
  const x = (own(layout.groupOrders, hostId) ?? 0) * GROUP_PITCH
  const offset = own(layout.hostOffsets, hostId)
  return { x: x + (offset?.x ?? 0), y: offset?.y ?? 0 }
}

export function getCanvasGroupPosition(
  layout: CanvasModeLayout,
  mode: GlobalCanvasGroupingMode,
  groupKey: string
): CanvasPoint {
  return mode === 'host'
    ? getCanvasHostPosition(layout, groupKey)
    : { x: (own(layout.groupOrders, groupKey) ?? 0) * GROUP_PITCH, y: 0 }
}

export function layoutCanvasHostColumns(
  visibleCards: readonly CanvasSessionCardModel[],
  layout: CanvasModeLayout,
  sizes: CanvasHostColumnSizes
): Record<string, CanvasPoint> {
  const nextY = new Map<string, number>()
  const positions = new Map<string, CanvasPoint>()
  for (const card of [...visibleCards].sort((a, b) => a.slotOrder - b.slotOrder)) {
    const origin = getCanvasHostPosition(layout, card.hostId)
    const hubHeight = own(sizes.hubs, card.hostId)?.height ?? 126
    const y = nextY.get(card.hostId) ?? origin.y + hubHeight + HOST_COLUMN_GAP
    const height = Math.max(
      own(sizes.cards, card.rowKey)?.height ?? 144,
      card.customSize?.height ?? 0
    )
    // Keep the slot reserved when a drag overrides the card's position.
    nextY.set(card.hostId, y + height + HOST_COLUMN_GAP)

    const manual = own(layout.cardPositions, card.rowKey)
    positions.set(
      card.rowKey,
      manual ? { x: origin.x + manual.x, y: origin.y + manual.y } : { x: origin.x, y }
    )
  }
  return Object.fromEntries(positions)
}

export function layoutCanvasCards(input: {
  cards: readonly CanvasSessionCardModel[]
  layout: CanvasModeLayout
  groupingMode: GlobalCanvasGroupingMode
  scope: GlobalCanvasScopeFilter
  tray: readonly string[]
  now: number
  focusRowKey?: string
}): { card: CanvasSessionCardModel; position: CanvasPoint }[] {
  const { cards, groupingMode, layout, scope, now } = input
  const tray = new Set(input.tray)
  const result: { card: CanvasSessionCardModel; position: CanvasPoint }[] = []
  for (const card of cards) {
    if (card.rowKey !== input.focusRowKey && !isCanvasCardInScope(card, scope, now)) {
      continue
    }
    const slot = own(layout.slots, card.rowKey)
    if (!slot || slot.groupKey !== canvasLayoutGroupKey(card, groupingMode)) {
      continue
    }
    const origin = getCanvasGroupPosition(layout, groupingMode, slot.groupKey)
    const manual = own(layout.cardPositions, card.rowKey)
    const position = manual
      ? { x: manual.x + origin.x, y: manual.y + origin.y }
      : { x: origin.x, y: origin.y + HEADER_HEIGHT + slot.slotOrder * CARD_PITCH }
    result.push({
      card: {
        ...card,
        slotOrder: slot.slotOrder,
        tuckedInTray: card.visualState !== 'settled' && tray.has(card.rowKey)
      },
      position
    })
  }
  return result
}
