import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react'
import { ForkCollapse } from '@/components/fork-motion/ForkCollapse'
import { HoverHighlightMenu } from '@/components/fork-motion/HoverHighlightMenu'
import { useForkPresence } from '@/components/fork-motion/use-fork-presence'
import { cn } from '@/lib/class-names'
import type { ChatMarginBriefModelOption, ChatMarginMemoRecord } from './chat-margins-contracts'
import {
  CHAT_MARGIN_FLOATING_BOTTOM_MARGIN_PX,
  clampFloatingMemoPosition,
  type ChatMarginGeometry
} from './chat-margins-geometry'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import type { ChatMarginFloatingPoint } from './chat-margins-prefs'

const DRAG_THRESHOLD_PX = 4

type MemoDragState = {
  pointerId: number
  startX: number
  startY: number
  offsetX: number
  offsetY: number
  cardWidth: number
  cardHeight: number
  containerLeft: number
  containerTop: number
  containerWidth: number
  containerHeight: number
  moved: boolean
  lastPos: ChatMarginFloatingPoint | null
}

export function useMemoFloatingDrag(args: {
  rootRef: RefObject<HTMLElement | null>
  memoRef: RefObject<HTMLDivElement | null>
  geometry: ChatMarginGeometry
  measuredHeight: number | null
  onCommit: (pos: ChatMarginFloatingPoint) => void
}): {
  dragPos: ChatMarginFloatingPoint | null
  isDragging: boolean
  resetDrag: () => void
  onPointerDown: (event: PointerEvent<HTMLDivElement>) => void
  onPointerMove: (event: PointerEvent<HTMLDivElement>) => void
  onPointerUp: (event: PointerEvent<HTMLDivElement>) => void
  onPointerCancel: (event: PointerEvent<HTMLDivElement>) => void
  onLostPointerCapture: (event: PointerEvent<HTMLDivElement>) => void
} {
  const { rootRef, memoRef, geometry, measuredHeight, onCommit } = args
  const dragRef = useRef<MemoDragState | null>(null)
  const [dragPos, setDragPos] = useState<ChatMarginFloatingPoint | null>(null)
  const [isDragging, setIsDragging] = useState(false)

  const resetDrag = (): void => {
    dragRef.current = null
    setDragPos(null)
    setIsDragging(false)
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest('button'))) {
      return
    }
    const containerEl = rootRef.current
    const cardEl = memoRef.current
    if (!containerEl || !cardEl) {
      return
    }
    const containerRect = containerEl.getBoundingClientRect()
    const cardRect = cardEl.getBoundingClientRect()
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: event.clientX - cardRect.left,
      offsetY: event.clientY - cardRect.top,
      cardWidth: cardRect.width || geometry.rightMemoWidth,
      cardHeight: cardRect.height || measuredHeight || 160,
      containerLeft: containerRect.left,
      containerTop: containerRect.top,
      containerWidth: containerRect.width || geometry.containerWidth,
      containerHeight: containerRect.height || geometry.containerHeight,
      moved: false,
      lastPos: null
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) {
      return
    }
    if (
      !drag.moved &&
      Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_THRESHOLD_PX
    ) {
      return
    }
    drag.moved = true
    const clamped = clampFloatingMemoPosition(
      {
        left: event.clientX - drag.containerLeft - drag.offsetX,
        top: event.clientY - drag.containerTop - drag.offsetY
      },
      { width: drag.cardWidth, height: drag.cardHeight },
      { width: drag.containerWidth, height: drag.containerHeight },
      geometry.topInsetPx,
      CHAT_MARGIN_FLOATING_BOTTOM_MARGIN_PX
    )
    drag.lastPos = clamped
    setIsDragging(true)
    setDragPos(clamped)
  }

  const onPointerCancel = (event: PointerEvent<HTMLDivElement>): void => {
    if (dragRef.current?.pointerId === event.pointerId) {
      resetDrag()
    }
  }

  const onPointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) {
      return
    }
    dragRef.current = null
    setIsDragging(false)
    if (drag.moved && drag.lastPos) {
      onCommit(drag.lastPos)
    }
    setDragPos(null)
  }

  return {
    dragPos,
    isDragging,
    resetDrag,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onLostPointerCapture: onPointerCancel
  }
}

export function SessionMemoPreClearStrip({
  visible,
  preClearMemo,
  expanded,
  carried,
  carrying,
  notesDisabled,
  copy,
  onToggleExpanded,
  onCarryOver
}: {
  visible: boolean
  preClearMemo: ChatMarginMemoRecord
  expanded: boolean
  carried: boolean
  carrying: boolean
  notesDisabled: boolean
  copy: ChatMarginsCopy
  onToggleExpanded: () => void
  onCarryOver: () => void
}): React.JSX.Element {
  return (
    <div className="orca-cm-preclear" data-memo-preclear-strip={visible ? 'true' : undefined}>
      <div className="orca-cm-preclear-row">
        <button type="button" className="orca-cm-op-btn is-accent" onClick={onToggleExpanded}>
          {expanded ? copy.memoPreClearToggleHide : copy.memoPreClearToggleShow}
        </button>
        {preClearMemo.notes.length > 0 ? (
          <button
            type="button"
            data-memo-preclear-carry-btn="true"
            className="orca-cm-op-btn"
            disabled={carried || carrying || notesDisabled}
            onClick={onCarryOver}
          >
            {carried ? copy.memoPreClearCarried : copy.memoPreClearCarryOver}
          </button>
        ) : null}
      </div>
      <ForkCollapse open={expanded}>
        <div className="orca-cm-preclear-preview">
          {preClearMemo.brief?.text ? <div>{preClearMemo.brief.text}</div> : null}
          {preClearMemo.notes.map((note) => (
            <div key={note.id}>· {note.text}</div>
          ))}
        </div>
      </ForkCollapse>
    </div>
  )
}

export function SessionMemoModelPicker({
  models,
  preferredModelId,
  generating,
  open,
  menuAlignLeft = false,
  menuOpenUpward = false,
  menuMaxHeightPx = 220,
  copy,
  onOpenChange,
  onLoadModels,
  onSelectModelId,
  onTriggerBrief
}: {
  models: readonly ChatMarginBriefModelOption[]
  preferredModelId: string | null
  generating: boolean
  open: boolean
  menuAlignLeft?: boolean
  menuOpenUpward?: boolean
  menuMaxHeightPx?: number
  copy: ChatMarginsCopy
  onOpenChange: (open: boolean) => void
  onLoadModels: () => Promise<ChatMarginBriefModelOption[]> | void
  onSelectModelId: (modelId: string | null) => void
  onTriggerBrief: () => void
}): React.JSX.Element {
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const pickerBtnRef = useRef<HTMLButtonElement | null>(null)
  const hasOptInOnlyModel = models.some((option) => option.leavesCliHistory && !option.isDefault)
  const showPicker =
    models.length > 1 ||
    hasOptInOnlyModel ||
    (preferredModelId !== null && !models.some((option) => option.id === preferredModelId))

  const presence = useForkPresence(open && showPicker)

  useEffect(() => {
    if (!open) {
      return
    }
    const onPointerDown = (event: globalThis.PointerEvent): void => {
      if (
        wrapRef.current &&
        event.target instanceof Node &&
        !wrapRef.current.contains(event.target)
      ) {
        onOpenChange(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault()
        event.stopPropagation()
        onOpenChange(false)
        pickerBtnRef.current?.focus()
      }
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [onOpenChange, open])

  return (
    <div className="orca-cm-model-wrap" ref={wrapRef}>
      <button
        type="button"
        data-memo-ai-brief-btn="true"
        className="orca-cm-op-btn is-accent"
        disabled={generating}
        onClick={(event) => {
          event.stopPropagation()
          onOpenChange(false)
          onTriggerBrief()
        }}
      >
        {generating ? copy.memoGenerating : copy.memoAiBrief}
      </button>
      {showPicker ? (
        <button
          ref={pickerBtnRef}
          type="button"
          data-memo-model-picker-btn="true"
          className="orca-cm-op-btn"
          aria-label={copy.memoModelPickerLabel}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={(event) => {
            event.stopPropagation()
            void onLoadModels()
            onOpenChange(!open)
          }}
        >
          ▾
        </button>
      ) : null}
      {presence.present ? (
        <div
          className={cn(
            'orca-cm-model-menu orca-fm-popover',
            menuAlignLeft && 'is-align-left',
            menuOpenUpward && 'is-open-up'
          )}
          data-memo-model-menu={open && showPicker ? 'true' : undefined}
          data-fm-state={presence.state}
          inert={!open || !showPicker}
          aria-hidden={!open || !showPicker}
          onAnimationEnd={presence.onAnimationEnd}
          data-menu-align-x={menuAlignLeft ? 'left' : 'right'}
          data-menu-align-y={menuOpenUpward ? 'up' : 'down'}
          style={{ maxHeight: menuMaxHeightPx }}
          role="menu"
        >
          <HoverHighlightMenu
            className="orca-cm-model-options"
            items={[
              {
                id: '',
                label: (
                  <MemoModelLabel selected={preferredModelId === null}>
                    {copy.memoModelDefault}
                  </MemoModelLabel>
                )
              },
              ...models.map((option) => ({
                id: option.id,
                label: (
                  <MemoModelLabel
                    selected={preferredModelId === option.id}
                    warning={option.leavesCliHistory ? copy.memoModelLeavesHistory : undefined}
                  >
                    {option.label}
                  </MemoModelLabel>
                )
              }))
            ]}
            onSelect={(id) => {
              onSelectModelId(id || null)
              onOpenChange(false)
              pickerBtnRef.current?.focus()
            }}
          />
        </div>
      ) : null}
    </div>
  )
}

function MemoModelLabel({
  selected,
  warning,
  children
}: {
  selected: boolean
  warning?: string
  children: string
}) {
  return (
    <span
      className="orca-cm-model-label"
      ref={(element) => {
        // The shared menu owns its buttons; retain the radio semantics on the actual controls.
        const button = element?.closest('button')
        button?.setAttribute('role', 'menuitemradio')
        button?.setAttribute('aria-checked', String(selected))
      }}
    >
      <span>{children}</span>
      {warning ? <span className="orca-cm-model-warn">{warning}</span> : null}
    </span>
  )
}
