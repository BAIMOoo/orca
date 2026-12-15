import { useEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'
import type { ChatMarginSpanPreset, ChatMarginTreeModel } from './chat-margins-contracts'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import {
  isChatMarginTreeNodeNavigable,
  isNavigableTreeOpenOutcome,
  type ChatMarginNodeOpenOutcome
} from './chat-margins-navigation'
import {
  TREE_VIEWPORT_MIN_SCALE,
  computeCenteredTreePan,
  computePanToRevealNode,
  computeSessionTreeLayout,
  type PositionedTreeNode
} from './chat-margins-tree-layout'
import { SessionTreeSvg, type SessionTreePanState } from './SessionTreeSvg'

const OVERVIEW_WIDTH = 820
const OVERVIEW_HEIGHT = 480
const SPAN_PRESETS: readonly ChatMarginSpanPreset[] = ['compact', 'normal', 'airy']
const FOCUSABLE_SELECTOR =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) {
    return []
  }
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) => !element.hasAttribute('disabled') && element.getAttribute('aria-hidden') !== 'true'
  )
}

export function SessionTreeOverview({
  tree,
  spanPreset,
  collapsedIds,
  allCollapsed,
  copy,
  onSelectSpanPreset,
  onToggleAll,
  onToggleBranch,
  onSelectNode,
  onClose
}: {
  tree: ChatMarginTreeModel
  spanPreset: ChatMarginSpanPreset
  collapsedIds: ReadonlySet<string>
  allCollapsed: boolean
  copy: ChatMarginsCopy
  onSelectSpanPreset: (preset: ChatMarginSpanPreset) => void
  onToggleAll: () => void
  onToggleBranch: (nodeId: string) => void
  onSelectNode: (node: PositionedTreeNode) => ChatMarginNodeOpenOutcome | void
  onClose: () => void
}): React.JSX.Element {
  const [userPan, setUserPan] = useState<SessionTreePanState | null>(null)
  const [isPanning, setIsPanning] = useState(false)
  const [hovered, setHovered] = useState<{ item: PositionedTreeNode; x: number; y: number } | null>(
    null
  )
  const [bodySize, setBodySize] = useState({ width: OVERVIEW_WIDTH, height: OVERVIEW_HEIGHT })

  const cardRef = useRef<HTMLDivElement | null>(null)
  const closeBtnRef = useRef<HTMLButtonElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const previouslyFocusedRef = useRef<HTMLElement | null>(null)
  const navigatedOutRef = useRef(false)
  const dragRef = useRef<{
    pointerId: number
    sx: number
    sy: number
    ox: number
    oy: number
  } | null>(null)

  const layout = useMemo(
    () =>
      computeSessionTreeLayout({
        nodes: tree.nodes,
        rootId: tree.rootId,
        currentNodeId: tree.currentNodeId,
        spanPreset,
        collapsedIds,
        viewportWidth: Math.max(240, bodySize.width),
        rootY: 42
      }),
    [bodySize.width, tree.nodes, tree.rootId, tree.currentNodeId, spanPreset, collapsedIds]
  )

  const centeredPan = useMemo(
    () =>
      computeCenteredTreePan(
        layout,
        Math.max(240, bodySize.width),
        Math.max(220, bodySize.height),
        {
          minScale: TREE_VIEWPORT_MIN_SCALE,
          maxScale: 1,
          targetRootY: 42
        }
      ),
    [bodySize.height, bodySize.width, layout]
  )

  const pan = userPan ?? centeredPan

  useEffect(() => {
    const bodyEl = bodyRef.current
    if (!bodyEl || typeof ResizeObserver === 'undefined') {
      return
    }
    const updateSize = (): void => {
      const rect = bodyEl.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        const nextW = Math.round(rect.width)
        const nextH = Math.round(rect.height)
        setBodySize((prev) =>
          prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH }
        )
      }
    }
    updateSize()
    const observer = new ResizeObserver(updateSize)
    observer.observe(bodyEl)
    return () => observer.disconnect()
  }, [])

  // Move focus into the modal on mount, trap Tab within the dialog, and restore trigger focus on close.
  useEffect(() => {
    previouslyFocusedRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null
    const initialFocus =
      closeBtnRef.current ?? getFocusableElements(cardRef.current)[0] ?? cardRef.current
    initialFocus?.focus()

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
        return
      }
      if (event.key === 'Tab') {
        const card = cardRef.current
        if (!card) {
          return
        }
        const focusables = getFocusableElements(card)
        if (focusables.length === 0) {
          event.preventDefault()
          card.focus()
          return
        }
        const first = focusables[0]!
        const last = focusables.at(-1)!
        const active = document.activeElement
        if (!active || !card.contains(active)) {
          event.preventDefault()
          ;(event.shiftKey ? last : first).focus()
          return
        }
        if (event.shiftKey && active === first) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && active === last) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      if (!navigatedOutRef.current && previouslyFocusedRef.current?.isConnected) {
        previouslyFocusedRef.current.focus()
      }
    }
  }, [onClose])

  const clearPanDrag = (pointerId: number): void => {
    if (dragRef.current && dragRef.current.pointerId === pointerId) {
      dragRef.current = null
      setIsPanning(false)
    }
  }

  return (
    <div
      className="orca-cm-overview-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={copy.overviewTitle}
      data-session-tree-overview="true"
      data-native-chat-typing-redirect-ignore="true"
      onClick={onClose}
    >
      <div
        ref={cardRef}
        tabIndex={-1}
        className="orca-cm-overview-card"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="orca-cm-overview-head">
          <div className="orca-cm-draft-group orca-cm-overview-title-group">
            <span className="orca-cm-overview-title">{copy.overviewTitle}</span>
            <span className="orca-cm-overview-hint">{copy.overviewHint}</span>
          </div>
          <div className="orca-cm-draft-group orca-cm-overview-actions">
            {SPAN_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                aria-pressed={spanPreset === preset}
                className={cn('orca-cm-draft-btn', spanPreset === preset && 'is-on')}
                onClick={() => onSelectSpanPreset(preset)}
              >
                {copy.spanLabels[preset]}
              </button>
            ))}
            <span className="orca-cm-draft-sep" />
            <button type="button" className="orca-cm-draft-btn" onClick={onToggleAll}>
              {allCollapsed ? copy.expandAll : copy.collapseAll}
            </button>
            <span className="orca-cm-draft-sep" />
            <button
              type="button"
              data-overview-center-btn="true"
              className="orca-cm-draft-btn"
              onClick={() => setUserPan(null)}
            >
              {copy.centerView}
            </button>
            <span className="orca-cm-draft-sep" />
            <button
              ref={closeBtnRef}
              type="button"
              data-overview-close-btn="true"
              className="orca-cm-draft-btn is-on"
              onClick={onClose}
            >
              {copy.overviewClose}
            </button>
          </div>
        </div>

        <div
          ref={bodyRef}
          className={cn('orca-cm-overview-body', isPanning && 'is-panning')}
          onPointerDown={(event) => {
            if (event.button !== 0) {
              return
            }
            if (event.target instanceof Element && event.target.closest('.orca-cm-node')) {
              return
            }
            dragRef.current = {
              pointerId: event.pointerId,
              sx: event.clientX,
              sy: event.clientY,
              ox: pan.x,
              oy: pan.y
            }
            setIsPanning(true)
            event.currentTarget.setPointerCapture?.(event.pointerId)
          }}
          onPointerMove={(event) => {
            const drag = dragRef.current
            if (!drag || drag.pointerId !== event.pointerId) {
              return
            }
            setUserPan({
              ...pan,
              x: drag.ox + (event.clientX - drag.sx),
              y: drag.oy + (event.clientY - drag.sy)
            })
          }}
          onPointerUp={(event) => clearPanDrag(event.pointerId)}
          onPointerCancel={(event) => clearPanDrag(event.pointerId)}
          onLostPointerCapture={(event) => clearPanDrag(event.pointerId)}
          onWheel={(event) => {
            event.preventDefault()
            const delta = event.deltaY < 0 ? 0.08 : -0.08
            setUserPan({
              ...pan,
              scale: Math.max(
                TREE_VIEWPORT_MIN_SCALE,
                Math.min(1.65, Number((pan.scale + delta).toFixed(2)))
              )
            })
          }}
        >
          <SessionTreeSvg
            layout={layout}
            pan={pan}
            viewWidth={Math.max(240, bodySize.width)}
            viewHeight={Math.max(220, bodySize.height)}
            anchorX={null}
            showAnchorLine={false}
            copy={copy}
            onSelectNode={(item) => {
              const outcome = onSelectNode(item)
              const didNavigate =
                outcome !== undefined
                  ? isNavigableTreeOpenOutcome(outcome)
                  : isChatMarginTreeNodeNavigable(item.node)
              if (didNavigate) {
                navigatedOutRef.current = true
                onClose()
              }
            }}
            onToggleBranch={onToggleBranch}
            onFocusNode={(item) => {
              const nextPan = computePanToRevealNode(
                item,
                pan,
                Math.max(240, bodySize.width),
                Math.max(220, bodySize.height)
              )
              if (nextPan !== pan) {
                setUserPan(nextPan)
              }
            }}
            onHoverNode={(event, item) => {
              if (!event || !item || !bodyRef.current) {
                setHovered(null)
                return
              }
              const rect = bodyRef.current.getBoundingClientRect()
              const tipMaxW = Math.min(300, Math.max(180, rect.width - 16))
              const rawX = event.clientX - rect.left + 14
              const rawY = event.clientY - rect.top - 16
              setHovered({
                item,
                x: Math.max(8, Math.min(rect.width - tipMaxW - 8, rawX)),
                y: Math.max(8, Math.min(rect.height - 84, rawY))
              })
            }}
          />

          {hovered ? (
            <div className="orca-cm-tip" style={{ left: hovered.x, top: hovered.y }}>
              <div className="orca-cm-tip-title">{hovered.item.node.label}</div>
              <div className="orca-cm-tip-meta">
                {hovered.item.node.meta ||
                  `${copy.statusLabels[hovered.item.node.status]} · ${copy.kindLabels[hovered.item.node.kind]}`}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
