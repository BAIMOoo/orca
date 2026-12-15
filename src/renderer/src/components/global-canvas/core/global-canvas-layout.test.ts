import { describe, expect, it } from 'vitest'
import { layoutCanvasProjectHubs, layoutCanvasProjects } from '../canvas-workspace-layout'
import {
  getCanvasHostPosition,
  isCanvasCardInScope,
  layoutCanvasHostColumns,
  selectCanvasCards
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
      const cards = selectCanvasCards({
        cards: [earlierKey, current],
        layout: snapshot.modes[mode],
        groupingMode: mode,
        scope: snapshot.scope,
        tray: snapshot.tray,
        now: 100
      })
      const sizes = { cards: {}, hubs: {} }
      const positions =
        mode === 'host'
          ? layoutCanvasHostColumns(cards, snapshot.modes.host, sizes)
          : layoutCanvasProjects(cards, snapshot.modes.project, [], sizes).cardPositions
      return {
        card: cards.find(({ rowKey }) => rowKey === current.rowKey),
        position: positions[current.rowKey]
      }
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
    expect(position('host')).toMatchObject({ card: { slotOrder: 1 }, position: { x: 0, y: 310 } })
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

  it('host_mode_columns_and_manual_drag_positions_preserved', () => {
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

  it.each([1, 3])(
    'project_mode_host_hub_does_not_overlap_project_frames_and_no_empty_slot_gap (%i hosts)',
    (hostCount) => {
      const hosts = ['local', 'remote-one', 'remote-two'].slice(0, hostCount).map((hostId) => ({
        hostId
      }))
      const first = { ...card, rowKey: 'first', groupKind: 'bot' as const }
      const settled = { ...first, rowKey: 'settled', visualState: 'settled' as const }
      const middle = { ...first, rowKey: 'middle' }
      const tucked = { ...first, rowKey: 'tucked' }
      const last = { ...first, rowKey: 'last' }
      const project = { ...card, rowKey: 'project' }
      const store = createGlobalCanvasLayoutStore()
      store.registerCards([first], hosts)
      store.registerCards([settled])
      store.registerCards([middle])
      store.registerCards([tucked])
      store.registerCards([last, project])
      store.setTuckedInTray(tucked.rowKey, true)
      const snapshot = store.getSnapshot()
      const input = {
        cards: [last, project, tucked, middle, settled, first],
        layout: snapshot.modes.project,
        groupingMode: 'project' as const,
        scope: 'active' as const,
        tray: snapshot.tray,
        now: 100
      }
      const sizes = {
        hubs: { 'remote-two': { width: 256, height: 170 } },
        cards: { first: { width: 256, height: 92 } }
      }
      const visible = selectCanvasCards(input).filter((card) => !card.tuckedInTray)
      const { cardPositions: positions, projectFrames: frames } = layoutCanvasProjects(
        visible,
        snapshot.modes.project,
        hosts,
        sizes
      )
      const hubs = layoutCanvasProjectHubs(hosts)

      expect(frames).toHaveLength(2)
      for (const [index, host] of hosts.entries()) {
        expect(hubs[host.hostId]).toEqual({ x: 36 + index * 304, y: 0 })
      }
      expect(frames.map(({ y }) => y)).toEqual(hostCount === 1 ? [158, 158] : [202, 202])
      expect(positions.middle.y - positions.first.y - 92).toBe(20)
      expect(positions.last.y - positions.middle.y - 144).toBe(20)
      expect(positions).not.toHaveProperty('tucked')
      expect(positions).not.toHaveProperty('settled')

      const updated = selectCanvasCards({
        ...input,
        cards: [first, { ...middle, visualState: 'needs_you' }, last, project, tucked, settled]
      }).filter((card) => !card.tuckedInTray)
      expect(layoutCanvasProjects(updated, snapshot.modes.project, hosts, sizes)).toEqual({
        cardPositions: positions,
        projectFrames: expect.arrayContaining([...frames])
      })

      store.setCardPosition('project', first.rowKey, { x: 60, y: 75 }, { x: 0, y: 0 })
      const dragged = layoutCanvasProjects(visible, store.getSnapshot().modes.project, hosts, sizes)
      expect(dragged.cardPositions.first).toEqual({ x: 60, y: 75 })
      expect(dragged.cardPositions.middle).toEqual(positions.middle)
      expect(dragged.projectFrames.map(({ y }) => y)).toEqual(frames.map(({ y }) => y))
      store.flush()
    }
  )
})
