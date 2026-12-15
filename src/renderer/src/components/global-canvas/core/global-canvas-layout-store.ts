import { useSyncExternalStore } from 'react'
import type {
  CanvasHostHubModel,
  CanvasSessionCardModel,
  CanvasViewport,
  GlobalCanvasGroupingMode,
  GlobalCanvasScopeFilter
} from '../../../../../shared/global-canvas/global-canvas-types'
import {
  decodeGlobalCanvasLayout,
  emptyCanvasModeLayout,
  emptyGlobalCanvasLayout,
  encodeGlobalCanvasLayout,
  GLOBAL_CANVAS_LAYOUT_STORAGE_KEY,
  MAX_LAYOUT_KEYS,
  MAX_LAYOUT_UNDO,
  validCanvasLayoutKey,
  validCanvasPoint,
  validCanvasViewport,
  type CanvasModeLayout,
  type CanvasPoint,
  type GlobalCanvasLayoutSnapshot
} from './global-canvas-layout-codec'
import { registerCanvasSlots } from './global-canvas-layout-engine'

export type { CanvasModeLayout, CanvasPoint, GlobalCanvasLayoutSnapshot }

type StorageAccess = Pick<Storage, 'getItem' | 'setItem'>
type CanvasHosts = readonly Pick<CanvasHostHubModel, 'hostId'>[]

function readLayout(
  storage: StorageAccess | undefined,
  storageKey: string
): GlobalCanvasLayoutSnapshot {
  try {
    return decodeGlobalCanvasLayout(storage?.getItem(storageKey) ?? null)
  } catch {
    return emptyGlobalCanvasLayout()
  }
}

function localStorageAccess(): StorageAccess | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

function retain<T>(record: Record<string, T>, keys: ReadonlySet<string>): Record<string, T> {
  const entries = Object.entries(record)
  const retained = entries.filter(([key]) => keys.has(key))
  return retained.length === entries.length ? record : Object.fromEntries(retained)
}

export function createGlobalCanvasLayoutStore(
  storage = localStorageAccess(),
  storageKey = GLOBAL_CANVAS_LAYOUT_STORAGE_KEY
) {
  let state = readLayout(storage, storageKey)
  let timer: ReturnType<typeof setTimeout> | undefined
  let memoryOnly = !storage
  const listeners = new Set<() => void>()
  const flush = (): void => {
    if (timer === undefined) {
      return
    }
    clearTimeout(timer)
    timer = undefined
    try {
      storage?.setItem(storageKey, encodeGlobalCanvasLayout(state))
    } catch {
      memoryOnly = true
    }
  }
  const commit = (next: GlobalCanvasLayoutSnapshot): void => {
    if (next === state) {
      return
    }
    state = next
    if (!memoryOnly) {
      timer ??= setTimeout(flush, 250)
    }
    for (const listener of listeners) {
      listener()
    }
  }
  const updateMode = (
    mode: GlobalCanvasGroupingMode,
    update: (layout: CanvasModeLayout) => CanvasModeLayout
  ): void => {
    const previous = state.modes[mode]
    const next = update(previous)
    if (next !== previous) {
      commit({ ...state, modes: { ...state.modes, [mode]: next } })
    }
  }
  const setPoint = (
    mode: GlobalCanvasGroupingMode,
    field: 'cardPositions' | 'hostOffsets',
    key: string,
    point: CanvasPoint
  ): void => {
    if (validCanvasLayoutKey(key) && validCanvasPoint(point)) {
      updateMode(mode, (layout) => {
        const existing = Object.hasOwn(layout[field], key) ? layout[field][key] : undefined
        if (existing?.x === point.x && existing.y === point.y) {
          return layout
        }
        if (!existing && Object.keys(layout[field]).length >= MAX_LAYOUT_KEYS) {
          return layout
        }
        return { ...layout, [field]: { ...layout[field], [key]: { ...point } } }
      })
    }
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    flush,
    setViewport(viewport: CanvasViewport): void {
      if (validCanvasViewport(viewport)) {
        commit({ ...state, viewport: { ...viewport } })
      }
    },
    setGroupingMode(groupingMode: GlobalCanvasGroupingMode): void {
      if (groupingMode !== state.groupingMode) {
        commit({ ...state, groupingMode })
      }
    },
    setScope(scope: GlobalCanvasScopeFilter): void {
      if (scope !== state.scope) {
        commit({ ...state, scope })
      }
    },
    registerCards(cards: readonly CanvasSessionCardModel[], hosts?: CanvasHosts): void {
      const host = registerCanvasSlots(state.modes.host, 'host', cards, hosts)
      const project = registerCanvasSlots(state.modes.project, 'project', cards)
      if (host !== state.modes.host || project !== state.modes.project) {
        commit({ ...state, modes: { host, project } })
      }
    },
    setCardPosition(
      mode: GlobalCanvasGroupingMode,
      rowKey: string,
      absolute: CanvasPoint,
      groupOrigin: CanvasPoint
    ): void {
      setPoint(mode, 'cardPositions', rowKey, {
        x: absolute.x - groupOrigin.x,
        y: absolute.y - groupOrigin.y
      })
    },
    setHostOffset(hostId: string, offset: CanvasPoint): void {
      setPoint('host', 'hostOffsets', hostId, offset)
    },
    setTuckedInTray(rowKey: string, tucked: boolean): void {
      if (tucked === state.tray.includes(rowKey)) {
        return
      }
      if (!tucked) {
        commit({ ...state, tray: state.tray.filter((key) => key !== rowKey) })
      } else if (state.tray.length < MAX_LAYOUT_KEYS && validCanvasLayoutKey(rowKey)) {
        commit({ ...state, tray: [...state.tray, rowKey] })
      }
    },
    organize(
      mode: GlobalCanvasGroupingMode,
      cards: readonly CanvasSessionCardModel[],
      hosts?: CanvasHosts
    ): void {
      const layout = state.modes[mode]
      commit({
        ...state,
        modes: {
          ...state.modes,
          [mode]: registerCanvasSlots(emptyCanvasModeLayout(), mode, cards, hosts)
        },
        undo: [...state.undo, { groupingMode: mode, layout }].slice(-MAX_LAYOUT_UNDO)
      })
    },
    undoOrganize(): boolean {
      const previous = state.undo.at(-1)
      if (!previous) {
        return false
      }
      commit({
        ...state,
        modes: { ...state.modes, [previous.groupingMode]: previous.layout },
        undo: state.undo.slice(0, -1)
      })
      return true
    },
    // Supply the full inventory, including offline and out-of-scope cards.
    pruneOrphans(rowKeys: ReadonlySet<string>, hostIds: ReadonlySet<string>): void {
      const prune = (
        layout: CanvasModeLayout,
        mode: GlobalCanvasGroupingMode
      ): CanvasModeLayout => {
        const slots = retain(layout.slots, rowKeys)
        const groups =
          mode === 'host' ? hostIds : new Set(Object.values(slots).map(({ groupKey }) => groupKey))
        return {
          slots,
          groupOrders: retain(layout.groupOrders, groups),
          cardPositions: retain(layout.cardPositions, rowKeys),
          hostOffsets: retain(layout.hostOffsets, hostIds)
        }
      }
      commit({
        ...state,
        modes: {
          host: prune(state.modes.host, 'host'),
          project: prune(state.modes.project, 'project')
        },
        tray: state.tray.filter((key) => rowKeys.has(key)),
        undo: state.undo.map(({ groupingMode, layout }) => ({
          groupingMode,
          layout: prune(layout, groupingMode)
        }))
      })
    }
  }
}

export type GlobalCanvasLayoutStore = ReturnType<typeof createGlobalCanvasLayoutStore>

export function useGlobalCanvasLayout(store: GlobalCanvasLayoutStore): GlobalCanvasLayoutSnapshot {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}
