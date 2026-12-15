import { useEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'
import type { ChatMarginSpanPreset, ChatMarginTreeModel } from './chat-margins-contracts'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import { computeSessionTreeLayout, type PositionedTreeNode } from './chat-margins-tree-layout'
import { SessionTreeSvg, type SessionTreePanState } from './SessionTreeSvg'

const OVERVIEW_WIDTH = 820
const OVERVIEW_HEIGHT = 480
const SPAN_PRESETS: readonly ChatMarginSpanPreset[] = ['compact', 'normal', 'airy']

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
  onSelectNode: (node: PositionedTreeNode) => void
  onClose: () => void
}): React.JSX.Element {
  const [pan, setPan] = useState<SessionTreePanState>({ x: 0, y: 0, scale: 1 })
  const [isPanning, setIsPanning] = useState(false)
  const [hovered, setHovered] = useState<{ item: PositionedTreeNode; x: number; y: number } | null>(
    null
  )
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const dragRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null)

  const layout = useMemo(
    () =>
      computeSessionTreeLayout({
        nodes: tree.nodes,
        rootId: tree.rootId,
        currentNodeId: tree.currentNodeId,
        spanPreset,
        collapsedIds,
        viewportWidth: OVERVIEW_WIDTH,
        rootY: 42
      }),
    [tree.nodes, tree.rootId, tree.currentNodeId, spanPreset, collapsedIds]
  )

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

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
      <div className="orca-cm-overview-card" onClick={(event) => event.stopPropagation()}>
        <div className="orca-cm-overview-head">
          <div className="orca-cm-draft-group">
            <span className="orca-cm-overview-title">{copy.overviewTitle}</span>
            <span className="orca-cm-overview-hint">{copy.overviewHint}</span>
          </div>
          <div className="orca-cm-draft-group">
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
              className="orca-cm-draft-btn"
              onClick={() => setPan({ x: 0, y: 0, scale: 1 })}
            >
              {copy.centerView}
            </button>
            <span className="orca-cm-draft-sep" />
            <button type="button" className="orca-cm-draft-btn is-on" onClick={onClose}>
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
            dragRef.current = { sx: event.clientX, sy: event.clientY, ox: pan.x, oy: pan.y }
            setIsPanning(true)
            event.currentTarget.setPointerCapture?.(event.pointerId)
          }}
          onPointerMove={(event) => {
            const drag = dragRef.current
            if (!drag) {
              return
            }
            setPan((prev) => ({
              ...prev,
              x: drag.ox + (event.clientX - drag.sx),
              y: drag.oy + (event.clientY - drag.sy)
            }))
          }}
          onPointerUp={() => {
            dragRef.current = null
            setIsPanning(false)
          }}
          onPointerCancel={() => {
            dragRef.current = null
            setIsPanning(false)
          }}
          onWheel={(event) => {
            event.preventDefault()
            const delta = event.deltaY < 0 ? 0.08 : -0.08
            setPan((prev) => ({
              ...prev,
              scale: Math.max(0.55, Math.min(1.65, Number((prev.scale + delta).toFixed(2))))
            }))
          }}
        >
          <SessionTreeSvg
            layout={layout}
            pan={pan}
            viewWidth={Math.max(OVERVIEW_WIDTH, layout.bounds.width)}
            viewHeight={Math.max(OVERVIEW_HEIGHT, layout.bounds.height)}
            anchorX={null}
            showAnchorLine={false}
            copy={copy}
            onSelectNode={(item) => {
              onSelectNode(item)
              if (!item.node.isCurrent) {
                onClose()
              }
            }}
            onToggleBranch={onToggleBranch}
            onHoverNode={(event, item) => {
              if (!event || !item || !bodyRef.current) {
                setHovered(null)
                return
              }
              const rect = bodyRef.current.getBoundingClientRect()
              const rawX = event.clientX - rect.left + 14
              const rawY = event.clientY - rect.top - 16
              setHovered({
                item,
                x: rawX + 228 > rect.width ? Math.max(8, rawX - 242) : rawX,
                y: Math.max(8, Math.min(rect.height - 68, rawY))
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
