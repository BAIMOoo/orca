import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { ForkCollapse } from '@/components/fork-motion/ForkCollapse'
import { SessionMemoCopyButton } from './SessionMemoCopyButton'
import { cn } from '@/lib/class-names'
import { useNow } from '@/lib/window-activity/use-now'
import { useKeepFloatingTerminalTriggerClear } from '@/components/floating-terminal/trigger/floating-terminal-trigger-keep-clear'
import type {
  ChatMarginBriefModelOption,
  ChatMarginBriefState,
  ChatMarginManualNote,
  ChatMarginMemoRecord
} from './chat-margins-contracts'
import { resolveFloatingMemoBox, type ChatMarginGeometry } from './chat-margins-geometry'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import { buildSessionMemoCreatedDisplay, normalizeSessionCreatedAt } from './chat-margins-memo-time'
import type { ChatMarginFloatingPoint } from './chat-margins-prefs'
import type { ChatMarginMemoHydrationStatus } from './use-chat-margin-memo'
import { SessionMemoHead, SessionMemoTrigger } from './SessionMemoHead'
import { SessionMemoPreClearStrip, useMemoFloatingDrag } from './SessionMemoModelPicker'
import { SessionMemoNotes } from './SessionMemoNotes'

const COLLAPSE_IN_MOTION = '.orca-fm-collapse:not([data-fm-state="open"]):not([hidden])'

type SessionMemoPanelProps = {
  rootRef: RefObject<HTMLElement | null>
  sessionKey?: string
  sessionCreatedAt?: number | null
  sessionCreatedAtLoading?: boolean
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
    sessionCreatedAt = null,
    sessionCreatedAtLoading = false,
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

  const validCreatedAt = normalizeSessionCreatedAt(sessionCreatedAt)
  const nowMs = useNow(60_000, isVisible && validCreatedAt !== null)
  const createdDisplay = buildSessionMemoCreatedDisplay({
    createdAt: validCreatedAt,
    loading: sessionCreatedAtLoading,
    nowMs,
    copy
  })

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
  const [bodyPresent, setBodyPresent] = useState(!effectiveCollapsed)
  const [collapseAnimating, setCollapseAnimating] = useState(!effectiveCollapsed)
  const bodyClosing = effectiveCollapsed && bodyPresent
  const compact = effectiveCollapsed && !bodyClosing
  const persistedLifted = !isNarrowMode && lifted && floatingPosition !== null
  const effectiveLifted = isNarrowTransientOpen || drag.isDragging || persistedLifted
  const notesDisabled = hydrationStatus !== 'ready'

  const preClearKey = preClearMemo
    ? `${sessionKey}:${preClearMemo.storageKey}:${preClearMemo.updatedAt}`
    : null
  const preClearExpanded = preClearKey !== null && expandedPreClearKey === preClearKey
  const showPreClearStrip =
    Boolean(preClearMemo) &&
    brief === null &&
    ((preClearMemo?.brief?.text.trim().length ?? 0) > 0 || (preClearMemo?.notes.length ?? 0) > 0)

  const keepClear = isVisible && !shouldRetreatToPill && !effectiveCollapsed && !effectiveLifted
  useKeepFloatingTerminalTriggerClear(memoRef, keepClear && !collapseAnimating, {
    observeStyle: true
  })
  useLayoutEffect(() => {
    const el = memoRef.current
    if (!el || shouldRetreatToPill) {
      return
    }
    // Follow the actual collapse lifecycle, including nested panels and timeout completion.
    const sync = () => {
      setBodyPresent(el.querySelector('.orca-cm-memo-collapse') !== null)
      setCollapseAnimating(el.querySelector(COLLAPSE_IN_MOTION) !== null)
    }
    const observer = new MutationObserver(sync)
    observer.observe(el, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-fm-state']
    })
    sync()
    return () => observer.disconnect()
  }, [effectiveCollapsed, preClearExpanded, shouldRetreatToPill, showPreClearStrip])
  const shouldMeasure = !shouldRetreatToPill && !collapseAnimating && !bodyClosing
  useLayoutEffect(() => {
    const el = memoRef.current
    if (!el || !shouldMeasure || typeof ResizeObserver === 'undefined') {
      return
    }
    const update = (): void => {
      if (el.querySelector(COLLAPSE_IN_MOTION) || el.classList.contains('is-collapsing')) {
        return
      }
      const nextHeight = Math.round(el.getBoundingClientRect().height)
      if (nextHeight > 0) {
        setMeasuredHeight((prev) => (prev === nextHeight ? prev : nextHeight))
      }
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [effectiveCollapsed, preClearExpanded, shouldMeasure, showPreClearStrip])

  if (shouldRetreatToPill) {
    return (
      <SessionMemoTrigger
        geometry={geometry}
        copy={copy}
        createdDetail={createdDisplay.detail}
        onOpen={() => {
          void onLoadModels()
          setNarrowOverlay({ sessionKey, position: null })
        }}
      />
    )
  }

  const dockedLeft = geometry.containerWidth - geometry.rightMemoWidth - geometry.rightRailOffsetPx
  const defaultNarrowPos = { left: Math.max(8, dockedLeft), top: geometry.memoDockedTopPx }
  const anchorFloatingPos =
    drag.dragPos ??
    (isNarrowTransientOpen
      ? (narrowOverlay?.position ?? defaultNarrowPos)
      : persistedLifted
        ? floatingPosition
        : null)

  const resolvedFloatingBox = anchorFloatingPos
    ? resolveFloatingMemoBox({
        position: anchorFloatingPos,
        cardWidth: geometry.rightMemoWidth,
        measuredHeight,
        collapsed: compact,
        containerWidth: geometry.containerWidth,
        containerHeight: geometry.containerHeight,
        topInsetPx: geometry.topInsetPx
      })
    : null

  const cardWidth = resolvedFloatingBox?.width ?? geometry.rightMemoWidth
  const cardLeft = resolvedFloatingBox?.left ?? Math.max(0, dockedLeft)
  const cardTop = resolvedFloatingBox?.top ?? geometry.memoDockedTopPx
  const menuAlignLeft = cardLeft < 180
  const menuSpaceBelow = Math.max(0, geometry.containerHeight - (cardTop + 36))
  const menuSpaceAbove = Math.max(0, cardTop - geometry.topInsetPx)
  const menuOpenUpward = menuSpaceBelow < 244 && menuSpaceAbove > menuSpaceBelow
  const menuAvailableVertical = menuOpenUpward ? menuSpaceAbove : menuSpaceBelow
  const menuMaxHeightPx = Math.min(220, Math.max(96, Math.floor(menuAvailableVertical - 12)))

  const panelStyle: CSSProperties = {
    left: resolvedFloatingBox?.left,
    right: resolvedFloatingBox ? undefined : geometry.rightRailOffsetPx,
    top: cardTop,
    width: compact ? undefined : cardWidth,
    maxHeight: compact
      ? undefined
      : (resolvedFloatingBox?.maxHeight ?? geometry.memoMaxDockedHeightPx)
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
        effectiveCollapsed && 'is-collapsed',
        bodyClosing && 'is-collapsing',
        !effectiveCollapsed && 'is-created-swap',
        !effectiveCollapsed && (modelMenuOpen || generating) && 'is-ops-pinned'
      )}
      style={panelStyle}
      onMouseEnter={() => void onLoadModels()}
      onFocusCapture={() => void onLoadModels()}
    >
      <SessionMemoHead
        collapsed={effectiveCollapsed}
        models={models}
        preferredModelId={preferredModelId}
        generating={generating}
        modelMenuOpen={modelMenuOpen}
        menuAlignLeft={menuAlignLeft}
        menuOpenUpward={menuOpenUpward}
        menuMaxHeightPx={menuMaxHeightPx}
        createdDisplay={createdDisplay}
        copy={copy}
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
        onModelMenuOpenChange={setModelMenuOpen}
        onLoadModels={onLoadModels}
        onSelectModelId={onSelectModelId}
        onTriggerBrief={() => onTriggerBrief()}
        onToggleCollapse={() => {
          setModelMenuOpen(false)
          if (isNarrowMode) {
            setNarrowOverlay(null)
          } else {
            onChangeCollapsed(!collapsed)
          }
        }}
      />

      <ForkCollapse open={!effectiveCollapsed} className="orca-cm-memo-collapse">
        <div className="orca-cm-memo-body scrollbar-sleek">
          {preClearMemo ? (
            <ForkCollapse key={sessionKey} open={showPreClearStrip}>
              <SessionMemoPreClearStrip
                visible={showPreClearStrip}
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
            </ForkCollapse>
          ) : null}

          <div className="orca-cm-summary-row">
            <p
              key={brief?.generatedAt ?? 'empty'}
              data-memo-brief-prose="true"
              className={cn(
                'orca-cm-summary-prose',
                generating && 'is-loading shimmer shimmer-steps-24',
                !generating && brief?.text && 'orca-fm-fade-up',
                !brief?.text && 'is-empty'
              )}
            >
              {brief?.text || copy.memoBriefEmpty}
            </p>
            <SessionMemoCopyButton
              text={[brief?.text, ...notes.map((note) => `• ${note.text}`)]
                .filter(Boolean)
                .join('\n')}
              copy={copy}
            />
          </div>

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
      </ForkCollapse>
    </aside>
  )
}
