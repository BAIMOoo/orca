import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { cn } from '@/lib/class-names'
import { useKeepFloatingTerminalTriggerClear } from '@/components/floating-terminal/trigger/floating-terminal-trigger-keep-clear'
import type {
  ChatMarginBriefModelOption,
  ChatMarginBriefState,
  ChatMarginManualNote,
  ChatMarginMemoRecord
} from './chat-margins-contracts'
import { resolveFloatingMemoBox, type ChatMarginGeometry } from './chat-margins-geometry'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import type { ChatMarginFloatingPoint } from './chat-margins-prefs'
import type { ChatMarginMemoHydrationStatus } from './use-chat-margin-memo'
import {
  SessionMemoModelPicker,
  SessionMemoPreClearStrip,
  useMemoFloatingDrag
} from './SessionMemoModelPicker'
import { SessionMemoNotes } from './SessionMemoNotes'

type SessionMemoPanelProps = {
  rootRef: RefObject<HTMLElement | null>
  sessionKey?: string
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
  carrying?: boolean
  hydrationStatus?: ChatMarginMemoHydrationStatus
  generating: boolean
  errorMessage: string | null
  noteErrorMessage?: string | null
  loadErrorMessage?: string | null
  models: readonly ChatMarginBriefModelOption[]
  copy: ChatMarginsCopy
  onLoadModels: () => Promise<ChatMarginBriefModelOption[]> | void
  onRetryLoad?: () => void
  onSelectModelId: (modelId: string | null) => void
  onChangeCollapsed: (collapsed: boolean) => void
  onCommitFloatingPosition: (position: ChatMarginFloatingPoint) => void
  onResetDock: () => void
  onTriggerBrief: (model?: ChatMarginBriefModelOption | null) => void
  onAddNote: (text: string) => Promise<boolean> | boolean | void
  onUpdateNote: (noteId: string, text: string) => Promise<boolean> | boolean | void
  onDeleteNote: (noteId: string) => Promise<boolean> | boolean | void
  onCarryOverPreClear: () => Promise<boolean> | boolean | void
}

export function SessionMemoPanel(props: SessionMemoPanelProps): React.JSX.Element {
  const {
    rootRef,
    sessionKey = '',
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
    carrying = false,
    hydrationStatus = 'ready',
    generating,
    errorMessage,
    noteErrorMessage = null,
    loadErrorMessage = null,
    models,
    copy,
    onLoadModels,
    onRetryLoad,
    onSelectModelId,
    onChangeCollapsed,
    onCommitFloatingPosition,
    onResetDock,
    onTriggerBrief,
    onAddNote,
    onUpdateNote,
    onDeleteNote,
    onCarryOverPreClear
  } = props
  const memoRef = useRef<HTMLDivElement | null>(null)
  const [modelMenuOpen, setModelMenuOpen] = useState(false)
  const [expandedPreClearKey, setExpandedPreClearKey] = useState<string | null>(null)
  const [measuredHeight, setMeasuredHeight] = useState<number | null>(null)
  const [narrowOverlay, setNarrowOverlay] = useState<{
    sessionKey: string
    position: ChatMarginFloatingPoint | null
  } | null>(null)

  const isNarrowMode = !geometry.canDockRight

  // Clear transient narrow overlay immediately when right-docking is restored so a later shrink retreats to pill.
  if (geometry.canDockRight && narrowOverlay !== null) {
    setNarrowOverlay(null)
  }
  const drag = useMemoFloatingDrag({
    rootRef,
    memoRef,
    geometry,
    measuredHeight,
    onCommit: (pos) => {
      if (isNarrowMode) {
        setNarrowOverlay({ sessionKey, position: pos })
      } else {
        onCommitFloatingPosition(pos)
      }
    }
  })

  const isNarrowTransientOpen =
    isNarrowMode && narrowOverlay !== null && narrowOverlay.sessionKey === sessionKey
  const shouldRetreatToPill = isNarrowMode && !isNarrowTransientOpen
  const effectiveCollapsed = isNarrowMode ? false : collapsed
  const effectiveLifted =
    isNarrowTransientOpen ||
    drag.isDragging ||
    (!isNarrowMode && lifted && floatingPosition !== null)
  const notesDisabled = hydrationStatus !== 'ready'

  useKeepFloatingTerminalTriggerClear(
    memoRef,
    isVisible && !shouldRetreatToPill && !effectiveCollapsed && !effectiveLifted
  )

  useEffect(() => {
    const el = memoRef.current
    if (!el || shouldRetreatToPill || typeof ResizeObserver === 'undefined') {
      return
    }
    const update = (): void => {
      const nextHeight = Math.round(el.getBoundingClientRect().height)
      if (nextHeight > 0) {
        setMeasuredHeight((prev) => (prev === nextHeight ? prev : nextHeight))
      }
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [effectiveCollapsed, isNarrowTransientOpen, shouldRetreatToPill])

  const preClearKey = preClearMemo
    ? `${sessionKey}:${preClearMemo.storageKey}:${preClearMemo.updatedAt}`
    : null
  const preClearExpanded = preClearKey !== null && expandedPreClearKey === preClearKey
  const showPreClearStrip =
    Boolean(preClearMemo) &&
    brief === null &&
    ((preClearMemo?.brief?.text.trim().length ?? 0) > 0 || (preClearMemo?.notes.length ?? 0) > 0)

  if (shouldRetreatToPill) {
    const isHeaderPill = geometry.rightPillPlacement === 'header'
    return (
      <button
        type="button"
        data-session-memo-trigger="true"
        data-pill-placement={geometry.rightPillPlacement}
        data-pill-compact={geometry.rightPillCompact ? 'true' : 'false'}
        data-native-chat-typing-redirect-ignore="true"
        className={cn(
          'orca-cm-edge-pill',
          isHeaderPill && 'is-header',
          geometry.rightPillCompact && 'is-compact'
        )}
        style={{ right: geometry.rightPillRightPx, top: geometry.rightPillTopPx }}
        aria-label={copy.memoRegionLabel}
        title={geometry.rightPillCompact ? copy.memoRegionLabel : undefined}
        onClick={() => {
          void onLoadModels()
          setNarrowOverlay({ sessionKey, position: null })
        }}
      >
        {geometry.rightPillCompact ? (
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
            <path
              d="M2.5 3.2h7M2.5 6h7M2.5 8.8h4.5"
              stroke="currentColor"
              strokeWidth="1.25"
              strokeLinecap="round"
            />
          </svg>
        ) : (
          <>
            <span className="orca-cm-edge-dot" aria-hidden="true" />
            <span>{copy.memoTitle}</span>
          </>
        )}
      </button>
    )
  }

  const defaultNarrowPos: ChatMarginFloatingPoint = {
    left: Math.max(
      8,
      geometry.containerWidth - geometry.rightMemoWidth - geometry.rightRailOffsetPx
    ),
    top: geometry.memoDockedTopPx
  }
  const anchorFloatingPos =
    drag.dragPos ??
    (isNarrowTransientOpen
      ? (narrowOverlay?.position ?? defaultNarrowPos)
      : !isNarrowMode && lifted && floatingPosition
        ? floatingPosition
        : null)

  const resolvedFloatingBox = anchorFloatingPos
    ? resolveFloatingMemoBox({
        position: anchorFloatingPos,
        cardWidth: geometry.rightMemoWidth,
        measuredHeight,
        collapsed: effectiveCollapsed,
        containerWidth: geometry.containerWidth,
        containerHeight: geometry.containerHeight,
        topInsetPx: geometry.topInsetPx
      })
    : null

  const cardWidth = resolvedFloatingBox ? resolvedFloatingBox.width : geometry.rightMemoWidth
  const cardLeft = resolvedFloatingBox
    ? resolvedFloatingBox.left
    : Math.max(0, geometry.containerWidth - geometry.rightRailOffsetPx - cardWidth)
  const cardTop = resolvedFloatingBox ? resolvedFloatingBox.top : geometry.memoDockedTopPx
  const menuAlignLeft = cardLeft < 180
  const menuSpaceBelow = geometry.containerHeight - (cardTop + 36)
  const menuSpaceAbove = cardTop - geometry.topInsetPx
  const menuOpenUpward = menuSpaceBelow < 244 && menuSpaceAbove > menuSpaceBelow
  const menuAvailableVertical = menuOpenUpward ? menuSpaceAbove : menuSpaceBelow
  const menuMaxHeightPx = Math.min(220, Math.max(96, Math.floor(menuAvailableVertical - 12)))

  const panelStyle: CSSProperties = resolvedFloatingBox
    ? {
        left: resolvedFloatingBox.left,
        top: resolvedFloatingBox.top,
        width: effectiveCollapsed ? undefined : resolvedFloatingBox.width,
        maxHeight: resolvedFloatingBox.maxHeight
      }
    : {
        right: geometry.rightRailOffsetPx,
        top: geometry.memoDockedTopPx,
        width: effectiveCollapsed ? undefined : geometry.rightMemoWidth,
        maxHeight: effectiveCollapsed ? undefined : geometry.memoMaxDockedHeightPx
      }

  return (
    <aside
      ref={memoRef}
      aria-label={copy.memoRegionLabel}
      data-session-memo-panel={effectiveLifted ? 'lifted' : 'docked'}
      data-memo-hydration={hydrationStatus}
      data-native-chat-typing-redirect-ignore="true"
      className={cn(
        'orca-cm-memo',
        effectiveLifted && 'is-lifted',
        drag.isDragging && 'is-dragging',
        effectiveCollapsed && 'is-collapsed'
      )}
      style={panelStyle}
      onMouseEnter={() => void onLoadModels()}
      onFocusCapture={() => void onLoadModels()}
    >
      <div
        className="orca-cm-memo-head"
        data-session-memo-head="true"
        title={copy.memoDragTitle}
        onPointerDown={drag.onPointerDown}
        onPointerMove={drag.onPointerMove}
        onPointerUp={drag.onPointerUp}
        onPointerCancel={drag.onPointerCancel}
        onLostPointerCapture={drag.onLostPointerCapture}
        onDoubleClick={() => {
          drag.resetDrag()
          if (isNarrowMode) {
            setNarrowOverlay(null)
          } else {
            onResetDock()
          }
        }}
      >
        <span className="orca-cm-memo-title">{copy.memoTitle}</span>
        <div className="orca-cm-memo-ops">
          {!effectiveCollapsed ? (
            <SessionMemoModelPicker
              models={models}
              preferredModelId={preferredModelId}
              generating={generating}
              open={modelMenuOpen}
              menuAlignLeft={menuAlignLeft}
              menuOpenUpward={menuOpenUpward}
              menuMaxHeightPx={menuMaxHeightPx}
              copy={copy}
              onOpenChange={setModelMenuOpen}
              onLoadModels={onLoadModels}
              onSelectModelId={onSelectModelId}
              onTriggerBrief={() => onTriggerBrief()}
            />
          ) : null}

          <button
            type="button"
            data-memo-collapse-btn="true"
            className="orca-cm-op-btn"
            onClick={(event) => {
              event.stopPropagation()
              setModelMenuOpen(false)
              if (isNarrowMode) {
                setNarrowOverlay(null)
              } else {
                onChangeCollapsed(!collapsed)
              }
            }}
          >
            {effectiveCollapsed ? copy.memoExpand : copy.memoCollapse}
          </button>
        </div>
      </div>

      {!effectiveCollapsed ? (
        <div className="orca-cm-memo-body scrollbar-sleek">
          {showPreClearStrip && preClearMemo ? (
            <SessionMemoPreClearStrip
              preClearMemo={preClearMemo}
              expanded={preClearExpanded}
              carried={preClearCarried}
              carrying={carrying}
              notesDisabled={notesDisabled}
              copy={copy}
              onToggleExpanded={() =>
                setExpandedPreClearKey((cur) => (cur === preClearKey ? null : preClearKey))
              }
              onCarryOver={() => void onCarryOverPreClear()}
            />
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
            <p className="orca-cm-brief-error" data-memo-brief-error="true" role="status">
              {errorMessage}
            </p>
          ) : null}

          <hr className="orca-cm-sep" />

          {loadErrorMessage ? (
            <div className="orca-cm-error-row" data-memo-load-error="true" role="alert">
              <p className="orca-cm-brief-error">{loadErrorMessage}</p>
              {onRetryLoad ? (
                <button
                  type="button"
                  data-memo-retry-load-btn="true"
                  className="orca-cm-op-btn is-accent"
                  onClick={onRetryLoad}
                >
                  {copy.memoRetry}
                </button>
              ) : null}
            </div>
          ) : null}

          {noteErrorMessage ? (
            <p className="orca-cm-brief-error" data-memo-save-error="true" role="alert">
              {noteErrorMessage}
            </p>
          ) : null}

          <SessionMemoNotes
            notes={notes}
            disabled={notesDisabled}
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
