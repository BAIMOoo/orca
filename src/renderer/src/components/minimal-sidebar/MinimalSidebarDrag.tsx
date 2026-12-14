import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type KeyboardCoordinateGetter,
  type UniqueIdentifier
} from '@dnd-kit/core'
import { SortableContext, useSortable } from '@dnd-kit/sortable'
import { GripVertical } from 'lucide-react'
import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  MinimalSidebarSplitPane,
  type MinimalSidebarSplitPaneProps
} from './MinimalSidebarSplitPane'
import type {
  MinimalSidebarOrderGroup,
  MinimalSidebarReorderRequest
} from './minimal-sidebar-manual-order'
import { canDragSettleRow } from './minimal-sidebar-settlement'
import type { MinimalSidebarRow } from './minimal-sidebar-types'

const SETTLED_ZONE = 'settled-zone'
const ACTIVE_ZONE = 'active-zone'

type OrderScope = {
  group: MinimalSidebarOrderGroup
  visibleKeys: readonly string[]
}

type DragItem = {
  key: string
  label: string
  order: OrderScope | null
  row?: MinimalSidebarRow
  settled: boolean
}

const DragEnabled = createContext(false)
const SortScope = createContext<OrderScope | null>(null)

function groupId(group: MinimalSidebarOrderGroup): string {
  return 'groupKey' in group ? JSON.stringify([group.list, group.groupKey]) : group.list
}

function sortableId(group: MinimalSidebarOrderGroup, key: string): string {
  return JSON.stringify([groupId(group), key])
}

function sameGroup(source: DragItem, target: DragItem | undefined): boolean {
  return Boolean(
    source.order && target?.order && groupId(source.order.group) === groupId(target.order.group)
  )
}

export function MinimalSidebarDrag({
  disabled,
  onReorder,
  onSettle,
  onRestore,
  onDraggingChange,
  children
}: {
  disabled: boolean
  onReorder: (request: Omit<MinimalSidebarReorderRequest, 'query'>) => void
  onSettle: (row: MinimalSidebarRow) => void
  onRestore: (row: MinimalSidebarRow) => void
  onDraggingChange?: (dragging: boolean) => void
  children: ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const [label, setLabel] = useState<string | null>(null)
  const keyboardTarget = useRef<UniqueIdentifier | null>(null)

  const keyboardCoordinates: KeyboardCoordinateGetter = (event, { context }) => {
    const { active, over, droppableRects } = context
    const item: DragItem | undefined = active?.data.current?.item
    if (!active || !item || (event.code !== 'ArrowUp' && event.code !== 'ArrowDown')) {
      return undefined
    }
    event.preventDefault()
    const { order } = item
    const ids = item.settled
      ? [ACTIVE_ZONE, active.id]
      : [
          ...(order ? order.visibleKeys.map((key) => sortableId(order.group, key)) : []),
          ...(item.row ? [SETTLED_ZONE] : [])
        ]
    const index = ids.indexOf(over?.id ?? active.id)
    const target = ids[index + (event.code === 'ArrowUp' ? -1 : 1)]
    const rect =
      target === active.id
        ? active.rect.current.initial
        : target === undefined
          ? undefined
          : droppableRects.get(target)
    if (rect && target !== undefined) {
      keyboardTarget.current = target
      return { x: rect.left, y: rect.top }
    }
    return undefined
  }
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: keyboardCoordinates, scrollBehavior: 'auto' })
  )

  const collisionDetection: CollisionDetection = (args) => {
    const item: DragItem | undefined = args.active.data.current?.item
    if (disabled || !item) {
      return []
    }
    if (!args.pointerCoordinates) {
      const target = args.droppableContainers.find(({ id }) => id === keyboardTarget.current)
      return target ? [{ id: target.id }] : []
    }
    const { x, y } = args.pointerCoordinates
    const hit = document.elementFromPoint(x, y)
    const droppableContainers = args.droppableContainers.filter(
      ({ id, data, node }) =>
        hit &&
        node.current?.contains(hit) &&
        (item.settled
          ? id === ACTIVE_ZONE
          : (id === SETTLED_ZONE && Boolean(item.row)) || sameGroup(item, data.current?.item))
    )
    return pointerWithin({ ...args, droppableContainers })
  }

  const endDrag = ({ active, over }: DragEndEvent): void => {
    setLabel(null)
    onDraggingChange?.(false)
    if (disabled || !over || active.id === over.id) {
      return
    }
    const source: DragItem | undefined = active.data.current?.item
    const target: DragItem | undefined = over.data.current?.item
    if (!source) {
      return
    }
    if (source.settled && source.row && over.id === ACTIVE_ZONE) {
      onRestore(source.row)
    } else if (!source.settled && source.row && over.id === SETTLED_ZONE) {
      if (canDragSettleRow(source.row).allowed) {
        onSettle(source.row)
      }
    } else if (source.order && target && sameGroup(source, target)) {
      onReorder({ ...source.order, activeKey: source.key, overKey: target.key })
    }
  }

  return (
    <DragEnabled.Provider value={!disabled}>
      <DndContext
        sensors={sensors}
        collisionDetection={collisionDetection}
        accessibility={{
          screenReaderInstructions: {
            draggable: t(
              'minimalSidebar.dragInstructions',
              'Press Space to pick up, use Up and Down to move, then press Space to drop or Escape to cancel.'
            )
          },
          announcements: {
            onDragStart: ({ active }) =>
              t('minimalSidebar.dragPickedUp', 'Picked up {{name}}', {
                name: active.data.current?.item?.label
              }),
            onDragOver: ({ active, over }) => {
              const row: MinimalSidebarRow | undefined = active.data.current?.item?.row
              if (row && over?.id === SETTLED_ZONE) {
                return settleDropHint(row, t).label
              }
              if (over?.id === ACTIVE_ZONE) {
                return t('minimalSidebar.dropToRestore', 'Drop to move back to active')
              }
              return over?.data.current?.item?.label
            },
            onDragEnd: () => t('minimalSidebar.dragEnded', 'Drag ended'),
            onDragCancel: () => t('minimalSidebar.dragCanceled', 'Drag canceled')
          }
        }}
        onDragStart={({ active, activatorEvent }) => {
          keyboardTarget.current = activatorEvent.type === 'keydown' ? active.id : null
          onDraggingChange?.(true)
          setLabel(active.data.current?.item?.label ?? null)
        }}
        onDragEnd={endDrag}
        onDragCancel={() => {
          setLabel(null)
          onDraggingChange?.(false)
        }}
      >
        {children}
        {typeof document !== 'undefined'
          ? createPortal(
              <DragOverlay dropAnimation={null} className="pointer-events-none">
                {!disabled && label ? (
                  <div className="orca-ms-drag-preview" aria-hidden="true">
                    <GripVertical className="size-3.5 shrink-0" />
                    <span className="truncate">{label}</span>
                  </div>
                ) : null}
              </DragOverlay>,
              document.body
            )
          : null}
      </DndContext>
    </DragEnabled.Provider>
  )
}

export function MinimalSidebarSortGroup({
  group,
  visibleKeys,
  children
}: OrderScope & { children: ReactNode }): React.JSX.Element {
  const scope = useMemo(() => ({ group, visibleKeys }), [group, visibleKeys])
  return (
    <SortScope.Provider value={scope}>
      <SortableContext id={groupId(group)} items={visibleKeys.map((key) => sortableId(group, key))}>
        {children}
      </SortableContext>
    </SortScope.Provider>
  )
}

export function MinimalSidebarDragItem({
  itemKey,
  label,
  row,
  settled = false,
  children
}: {
  itemKey: string
  label: string
  row?: MinimalSidebarRow
  settled?: boolean
  children: (handle: ReactNode) => ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const scope = useContext(SortScope)
  const order = settled ? null : scope
  const enabled = useContext(DragEnabled) && Boolean(settled || order)
  const id = order ? sortableId(order.group, itemKey) : JSON.stringify(['row', itemKey])
  const item: DragItem = { key: itemKey, label, row, order, settled }
  const {
    activeIndex,
    attributes,
    index,
    isDragging,
    isOver,
    listeners,
    setActivatorNodeRef,
    setNodeRef
  } = useSortable({
    id,
    data: { item },
    disabled: { draggable: !enabled, droppable: !enabled || settled }
  })
  const insertion =
    enabled && isOver && activeIndex >= 0 && !isDragging
      ? activeIndex < index
        ? 'after'
        : 'before'
      : undefined
  return (
    <div
      ref={setNodeRef}
      className="orca-ms-drag-item"
      data-dragging={enabled && isDragging ? '' : undefined}
      data-insert={insertion}
    >
      {children(
        enabled ? (
          <Button
            ref={setActivatorNodeRef}
            variant="ghost-muted-inset"
            size="icon-xs"
            type="button"
            className="shrink-0 cursor-grab touch-none active:cursor-grabbing"
            data-ms-drag-handle=""
            {...attributes}
            {...listeners}
            aria-label={t('minimalSidebar.dragHandle', 'Drag {{name}}', { name: label })}
          >
            <GripVertical aria-hidden="true" className="size-3.5" />
          </Button>
        ) : null
      )}
    </div>
  )
}

type DropHint = {
  readonly tone: 'allowed' | 'blocked'
  readonly label: string
}

function settleDropHint(row: MinimalSidebarRow, t: ReturnType<typeof useTranslate>): DropHint {
  const eligibility = canDragSettleRow(row)
  if (eligibility.allowed) {
    return { tone: 'allowed', label: t('minimalSidebar.dropToSettle', 'Drop to settle') }
  }
  return {
    tone: 'blocked',
    label:
      eligibility.reason === 'working'
        ? t('minimalSidebar.dropWorkingBlocked', 'Working · can’t settle')
        : t('minimalSidebar.dropNeedsYouBlocked', 'Needs you · can’t settle')
  }
}

export function useMinimalSidebarDropZone(zone: 'active' | 'settled') {
  const t = useTranslate()
  const enabled = useContext(DragEnabled)
  const { active, isOver, setNodeRef } = useDroppable({
    id: zone === 'active' ? ACTIVE_ZONE : SETTLED_ZONE,
    disabled: !enabled
  })
  const item: DragItem | undefined = active?.data.current?.item
  const hint: DropHint | null =
    enabled && isOver && item?.row
      ? zone === 'active'
        ? {
            tone: 'allowed',
            label: t('minimalSidebar.dropToRestore', 'Drop to move back to active')
          }
        : settleDropHint(item.row, t)
      : null
  return { setNodeRef, hint }
}

export function MinimalSidebarActiveDropZone({
  onMouseLeave,
  onScroll,
  children
}: {
  onMouseLeave: () => void
  onScroll: () => void
  children: ReactNode
}): React.JSX.Element {
  const { setNodeRef, hint } = useMinimalSidebarDropZone('active')
  return (
    <div
      ref={setNodeRef}
      className="orca-ms-scroll scrollbar-sleek"
      data-drop-tone={hint?.tone}
      onMouseLeave={onMouseLeave}
      onScroll={onScroll}
    >
      {hint ? (
        <div className="orca-ms-active-drop-hint">
          <span className={cn('orca-ms-drop-hint', hint.tone)}>{hint.label}</span>
        </div>
      ) : null}
      {children}
    </div>
  )
}

export function MinimalSidebarActiveSplitDropZone({
  upper,
  lower,
  hasUpper,
  hasLower,
  onMouseLeave,
  ...splitProps
}: Omit<MinimalSidebarSplitPaneProps, 'dropZoneRef' | 'dropTone' | 'containerProps'> & {
  onMouseLeave?: () => void
}): React.JSX.Element {
  const { setNodeRef, hint } = useMinimalSidebarDropZone('active')
  const dropHint = hint ? (
    <div className="orca-ms-active-drop-hint">
      <span className={cn('orca-ms-drop-hint', hint.tone)}>{hint.label}</span>
    </div>
  ) : null
  return (
    <MinimalSidebarSplitPane
      {...splitProps}
      upper={
        hasUpper || !hasLower ? (
          <>
            {dropHint}
            {upper}
          </>
        ) : (
          upper
        )
      }
      lower={
        !hasUpper && hasLower ? (
          <>
            {dropHint}
            {lower}
          </>
        ) : (
          lower
        )
      }
      hasUpper={hasUpper}
      hasLower={hasLower}
      dropZoneRef={setNodeRef}
      dropTone={hint?.tone}
      containerProps={onMouseLeave ? { onMouseLeave } : undefined}
    />
  )
}
