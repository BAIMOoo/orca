import { useRef, useState, type CSSProperties, type PointerEvent, type RefObject } from 'react'
import { cn } from '@/lib/class-names'
import { useKeepFloatingTerminalTriggerClear } from '@/components/floating-terminal/trigger/floating-terminal-trigger-keep-clear'
import type {
  ChatMarginBriefModelOption,
  ChatMarginBriefState,
  ChatMarginManualNote,
  ChatMarginMemoRecord
} from './chat-margins-contracts'
import { clampFloatingMemoPosition, type ChatMarginGeometry } from './chat-margins-geometry'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import type { ChatMarginFloatingPoint } from './chat-margins-prefs'
import { SessionMemoNotes } from './SessionMemoNotes'

const DRAG_THRESHOLD_PX = 4

export function SessionMemoPanel({
  rootRef,
  geometry,
  isVisible,
  collapsed,
  lifted,
  floatingPosition,
  preferredModelId,
  brief,
  notes,
  preClearMemo,
  preClearCarried,
  generating,
  errorMessage,
  models,
  copy,
  onLoadModels,
  onSelectModelId,
  onChangeCollapsed,
  onCommitFloatingPosition,
  onResetDock,
  onTriggerBrief,
  onAddNote,
  onUpdateNote,
  onDeleteNote,
  onCarryOverPreClear
}: {
  rootRef: RefObject<HTMLElement | null>
  geometry: ChatMarginGeometry
  isVisible: boolean
  collapsed: boolean
  lifted: boolean
  floatingPosition: ChatMarginFloatingPoint | null
  preferredModelId: string | null
  brief: ChatMarginBriefState | null
  notes: readonly ChatMarginManualNote[]
  preClearMemo: ChatMarginMemoRecord | null
  preClearCarried: boolean
  generating: boolean
  errorMessage: string | null
  models: readonly ChatMarginBriefModelOption[]
  copy: ChatMarginsCopy
  onLoadModels: () => void
  onSelectModelId: (modelId: string | null) => void
  onChangeCollapsed: (collapsed: boolean) => void
  onCommitFloatingPosition: (position: ChatMarginFloatingPoint) => void
  onResetDock: () => void
  onTriggerBrief: (model?: ChatMarginBriefModelOption | null) => void
  onAddNote: (text: string) => void
  onUpdateNote: (noteId: string, text: string) => void
  onDeleteNote: (noteId: string) => void
  onCarryOverPreClear: () => void
}): React.JSX.Element {
  const memoRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<{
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
  } | null>(null)

  const [dragPos, setDragPos] = useState<ChatMarginFloatingPoint | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [modelMenuOpen, setModelMenuOpen] = useState(false)
  const [preClearExpanded, setPreClearExpanded] = useState(false)

  const effectiveLifted = isDragging || (lifted && floatingPosition !== null)
  const shouldRetreatToPill = !geometry.canDockRight && !effectiveLifted

  useKeepFloatingTerminalTriggerClear(
    memoRef,
    isVisible && !shouldRetreatToPill && !collapsed && !effectiveLifted
  )

  const showPreClearStrip =
    Boolean(preClearMemo) &&
    brief === null &&
    ((preClearMemo?.brief?.text.trim().length ?? 0) > 0 || (preClearMemo?.notes.length ?? 0) > 0)

  const handleHeadPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) {
      return
    }
    if (event.target instanceof Element && event.target.closest('button')) {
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
      cardHeight: cardRect.height || 180,
      containerLeft: containerRect.left,
      containerTop: containerRect.top,
      containerWidth: containerRect.width || geometry.containerWidth,
      containerHeight: containerRect.height || geometry.containerHeight,
      moved: false,
      lastPos: null
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  const handleHeadPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) {
      return
    }
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) {
      return
    }
    drag.moved = true
    const raw = {
      left: event.clientX - drag.containerLeft - drag.offsetX,
      top: event.clientY - drag.containerTop - drag.offsetY
    }
    const clamped = clampFloatingMemoPosition(
      raw,
      { width: drag.cardWidth, height: drag.cardHeight },
      { width: drag.containerWidth, height: drag.containerHeight },
      geometry.topInsetPx
    )
    drag.lastPos = clamped
    setIsDragging(true)
    setDragPos(clamped)
  }

  const finishDrag = (event: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) {
      return
    }
    dragRef.current = null
    setIsDragging(false)
    if (drag.moved && drag.lastPos) {
      onCommitFloatingPosition(drag.lastPos)
    }
    setDragPos(null)
  }

  if (shouldRetreatToPill) {
    return (
      <button
        type="button"
        data-session-memo-trigger="true"
        data-native-chat-typing-redirect-ignore="true"
        className="orca-cm-edge-pill"
        style={{ right: geometry.rightRailOffsetPx, top: geometry.memoDockedTopPx }}
        aria-label={copy.memoRegionLabel}
        onClick={() => {
          onChangeCollapsed(false)
          const initialPos = clampFloatingMemoPosition(
            {
              left: Math.max(
                12,
                geometry.containerWidth - geometry.rightMemoWidth - geometry.rightRailOffsetPx
              ),
              top: geometry.memoDockedTopPx
            },
            { width: geometry.rightMemoWidth, height: 220 },
            { width: geometry.containerWidth, height: geometry.containerHeight },
            geometry.topInsetPx
          )
          onCommitFloatingPosition(initialPos)
        }}
      >
        <span className="orca-cm-edge-dot" aria-hidden="true" />
        <span>{copy.memoTitle}</span>
      </button>
    )
  }

  const resolvedPosition =
    dragPos ??
    (lifted && floatingPosition
      ? clampFloatingMemoPosition(
          floatingPosition,
          { width: geometry.rightMemoWidth, height: collapsed ? 36 : 200 },
          {
            width: Math.max(geometry.containerWidth, geometry.rightMemoWidth + 24),
            height: Math.max(geometry.containerHeight, 260)
          },
          geometry.topInsetPx
        )
      : null)

  const panelStyle: CSSProperties = resolvedPosition
    ? {
        left: resolvedPosition.left,
        top: resolvedPosition.top,
        width: collapsed ? undefined : geometry.rightMemoWidth,
        maxHeight: collapsed ? undefined : geometry.memoMaxDockedHeightPx
      }
    : {
        right: geometry.rightRailOffsetPx,
        top: geometry.memoDockedTopPx,
        width: collapsed ? undefined : geometry.rightMemoWidth,
        maxHeight: collapsed ? undefined : geometry.memoMaxDockedHeightPx
      }

  return (
    <aside
      ref={memoRef}
      aria-label={copy.memoRegionLabel}
      data-session-memo-panel={effectiveLifted ? 'lifted' : 'docked'}
      data-native-chat-typing-redirect-ignore="true"
      className={cn(
        'orca-cm-memo',
        effectiveLifted && 'is-lifted',
        isDragging && 'is-dragging',
        collapsed && 'is-collapsed'
      )}
      style={panelStyle}
      onMouseEnter={onLoadModels}
    >
      <div
        className="orca-cm-memo-head"
        data-session-memo-head="true"
        title={copy.memoDragTitle}
        onPointerDown={handleHeadPointerDown}
        onPointerMove={handleHeadPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onDoubleClick={() => {
          setDragPos(null)
          setIsDragging(false)
          onResetDock()
        }}
      >
        <span className="orca-cm-memo-title">{copy.memoTitle}</span>
        <div className="orca-cm-memo-ops">
          {!collapsed ? (
            <div className="orca-cm-model-wrap">
              <button
                type="button"
                data-memo-ai-brief-btn="true"
                className="orca-cm-op-btn is-accent"
                disabled={generating}
                onClick={(event) => {
                  event.stopPropagation()
                  setModelMenuOpen(false)
                  onTriggerBrief()
                }}
              >
                {generating ? copy.memoGenerating : copy.memoAiBrief}
              </button>
              {models.length > 1 ? (
                <button
                  type="button"
                  className="orca-cm-op-btn"
                  aria-label={copy.memoModelPickerLabel}
                  aria-expanded={modelMenuOpen}
                  onClick={(event) => {
                    event.stopPropagation()
                    onLoadModels()
                    setModelMenuOpen((open) => !open)
                  }}
                >
                  ▾
                </button>
              ) : null}
              {modelMenuOpen && models.length > 1 ? (
                <div className="orca-cm-model-menu" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    className={cn('orca-cm-model-item', preferredModelId === null && 'is-selected')}
                    onClick={() => {
                      onSelectModelId(null)
                      setModelMenuOpen(false)
                    }}
                  >
                    <span>{copy.memoModelDefault}</span>
                  </button>
                  {models.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      role="menuitem"
                      className={cn(
                        'orca-cm-model-item',
                        preferredModelId === option.id && 'is-selected'
                      )}
                      onClick={() => {
                        onSelectModelId(option.id)
                        setModelMenuOpen(false)
                        onTriggerBrief(option)
                      }}
                    >
                      <span>{option.label}</span>
                      {option.leavesCliHistory ? (
                        <span className="orca-cm-model-warn">{copy.memoModelLeavesHistory}</span>
                      ) : null}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <button
            type="button"
            data-memo-collapse-btn="true"
            className="orca-cm-op-btn"
            onClick={(event) => {
              event.stopPropagation()
              setModelMenuOpen(false)
              onChangeCollapsed(!collapsed)
            }}
          >
            {collapsed ? copy.memoExpand : copy.memoCollapse}
          </button>
        </div>
      </div>

      {!collapsed ? (
        <div className="orca-cm-memo-body scrollbar-sleek">
          {showPreClearStrip && preClearMemo ? (
            <div className="orca-cm-preclear" data-memo-preclear-strip="true">
              <div className="orca-cm-preclear-row">
                <button
                  type="button"
                  className="orca-cm-op-btn is-accent"
                  onClick={() => setPreClearExpanded((open) => !open)}
                >
                  {preClearExpanded ? copy.memoPreClearToggleHide : copy.memoPreClearToggleShow}
                </button>
                {preClearMemo.notes.length > 0 ? (
                  <button
                    type="button"
                    data-memo-preclear-carry-btn="true"
                    className="orca-cm-op-btn"
                    disabled={preClearCarried}
                    onClick={onCarryOverPreClear}
                  >
                    {preClearCarried ? copy.memoPreClearCarried : copy.memoPreClearCarryOver}
                  </button>
                ) : null}
              </div>
              {preClearExpanded ? (
                <div className="orca-cm-preclear-preview">
                  {preClearMemo.brief?.text ? <div>{preClearMemo.brief.text}</div> : null}
                  {preClearMemo.notes.map((note) => (
                    <div key={note.id}>· {note.text}</div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <p
            data-memo-brief-prose="true"
            className={cn(
              'orca-cm-summary-prose',
              generating && 'is-loading',
              !brief?.text && 'is-empty'
            )}
          >
            {brief?.text || copy.memoBriefEmpty}
          </p>

          {errorMessage ? (
            <p className="orca-cm-brief-error" role="status">
              {errorMessage}
            </p>
          ) : null}

          <hr className="orca-cm-sep" />

          <SessionMemoNotes
            notes={notes}
            copy={copy}
            onAddNote={onAddNote}
            onUpdateNote={onUpdateNote}
            onDeleteNote={onDeleteNote}
          />
        </div>
      ) : null}
    </aside>
  )
}
