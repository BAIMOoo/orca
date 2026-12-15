import { describe, expect, it } from 'vitest'
import {
  getCanvasHostPosition,
  isCanvasCardInScope,
  layoutCanvasCards,
  layoutCanvasHostColumns
} from './global-canvas-layout-engine'
import { createGlobalCanvasLayoutStore } from './global-canvas-layout-store'
import type { CanvasSessionCardModel } from './global-canvas-types'

const card: CanvasSessionCardModel = {
  rowKey: 'session:local\u0000one',
  hostId: 'local',
  hostLabel: 'Local',
  groupKey: 'folded-project',
  groupLabel: 'Project',
  groupKind: 'project',
  title: 'Fix test runner',
  kind: 'session',
  visualState: 'working',
  canSettle: false,
  lastActivityAt: 1,
  tuckedInTray: false,
  slotOrder: -1
}

describe('canvas layout persistence', () => {
  it('keeps first-seen placement across status, reload and an undoable sort', () => {
    let persisted: string | null = null
    const storage = {
      getItem: () => persisted,
      setItem: (_key: string, value: string) => {
        persisted = value
      }
    }
    const store = createGlobalCanvasLayoutStore(storage)
    const earlierKey = { ...card, rowKey: 'earlier-key' }
    store.registerCards([card])
    store.registerCards([earlierKey, card])
    store.setCardPosition('host', card.rowKey, { x: 120, y: 210 }, { x: 0, y: 0 })
    store.setCardPosition('project', card.rowKey, { x: 70, y: 80 }, { x: 0, y: 0 })
    store.setHostOffset('local', { x: 20, y: 30 })
    store.setGroupingMode('project')
    expect(persisted).toBeNull()
    store.flush()

    const reopened = createGlobalCanvasLayoutStore(storage)
    const current: CanvasSessionCardModel = { ...card, visualState: 'needs_you' }
    reopened.registerCards([earlierKey, current])
    const position = (mode: 'host' | 'project') => {
      const snapshot = reopened.getSnapshot()
      return layoutCanvasCards({
        cards: [current],
        layout: snapshot.modes[mode],
        groupingMode: mode,
        scope: snapshot.scope,
        tray: snapshot.tray,
        now: 100
      })[0]
    }
    expect(reopened.getSnapshot().groupingMode).toBe('project')
    expect(getCanvasHostPosition(reopened.getSnapshot().modes.host, 'local')).toEqual({
      x: 20,
      y: 30
    })
    expect(position('host')).toMatchObject({ card: { slotOrder: 0 }, position: { x: 140, y: 240 } })
    expect(position('project')).toMatchObject({
      card: { slotOrder: 0 },
      position: { x: 70, y: 80 }
    })
    reopened.organize('host', [earlierKey, current])
    expect(position('host')).toMatchObject({ card: { slotOrder: 1 }, position: { x: 0, y: 252 } })
    expect(reopened.undoOrganize()).toBe(true)
    expect(position('host')).toMatchObject({ card: { slotOrder: 0 }, position: { x: 140, y: 240 } })
    reopened.flush()
  })

  it('filters by exact scope without aging away protected viewed or active cards', () => {
    const now = 8 * 86_400_000
    const idle = { ...card, visualState: 'idle' as const, lastActivityAt: now - 86_400_000 }
    expect(isCanvasCardInScope(idle, 'active', now)).toBe(true)
    expect(isCanvasCardInScope(idle, 'active', now + 1)).toBe(false)
    expect(isCanvasCardInScope(idle, '7d', now + 1)).toBe(true)
    expect(isCanvasCardInScope({ ...idle, lastActivityAt: 1 }, '7d', now)).toBe(false)
    expect(isCanvasCardInScope({ ...idle, isProtectedViewed: true }, 'active', now + 1)).toBe(true)
    expect(isCanvasCardInScope(card, 'active', now)).toBe(true)
    expect(isCanvasCardInScope({ ...card, visualState: 'settled' }, '7d', now)).toBe(false)
    expect(isCanvasCardInScope({ ...card, visualState: 'settled' }, 'with_settled', now)).toBe(true)
  })

  it('packs sparse host slots by measured height while preserving manual offsets', () => {
    const store = createGlobalCanvasLayoutStore()
    const first = { ...card, rowKey: 'first', slotOrder: 2 }
    const moved = { ...card, rowKey: 'moved', slotOrder: 5 }
    const last = { ...card, rowKey: 'last', slotOrder: 9 }
    store.registerCards([first, moved, last])
    store.setCardPosition('host', moved.rowKey, { x: 300, y: 155 }, { x: 0, y: 0 })
    store.setHostOffset('local', { x: 25, y: -10 })

    const positions = layoutCanvasHostColumns(
      [last, moved, first],
      store.getSnapshot().modes.host,
      {
        cards: { first: { height: 175 }, moved: { height: 92 } },
        hubs: { local: { height: 110 } }
      }
    )
    expect(positions).toEqual({
      first: { x: 25, y: 120 },
      moved: { x: 325, y: 145 },
      last: { x: 25, y: 427 }
    })
    store.flush()
  })
})
