import type { PointerEvent } from 'react'
import { cn } from '@/lib/class-names'
import type { ChatMarginBriefModelOption } from './chat-margins-contracts'
import type { ChatMarginGeometry } from './chat-margins-geometry'
import type { ChatMarginsCopy } from './chat-margins-i18n'
import {
  buildMemoHeadTitle,
  buildMemoTriggerTitle,
  type SessionMemoCreatedDisplay
} from './chat-margins-memo-time'
import { SessionMemoModelPicker } from './SessionMemoModelPicker'

export function SessionMemoTrigger({
  geometry,
  copy,
  createdDetail,
  onOpen
}: {
  geometry: ChatMarginGeometry
  copy: ChatMarginsCopy
  createdDetail: string | null
  onOpen: () => void
}): React.JSX.Element {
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
      title={buildMemoTriggerTitle({
        compact: geometry.rightPillCompact,
        regionLabel: copy.memoRegionLabel,
        createdDetail
      })}
      onClick={onOpen}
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

export type SessionMemoHeadProps = {
  collapsed: boolean
  models: readonly ChatMarginBriefModelOption[]
  preferredModelId: string | null
  generating: boolean
  modelMenuOpen: boolean
  menuAlignLeft: boolean
  menuOpenUpward: boolean
  menuMaxHeightPx: number
  createdDisplay: SessionMemoCreatedDisplay
  copy: ChatMarginsCopy
  onPointerDown: (event: PointerEvent<HTMLDivElement>) => void
  onPointerMove: (event: PointerEvent<HTMLDivElement>) => void
  onPointerUp: (event: PointerEvent<HTMLDivElement>) => void
  onPointerCancel: (event: PointerEvent<HTMLDivElement>) => void
  onLostPointerCapture: (event: PointerEvent<HTMLDivElement>) => void
  onDoubleClick: () => void
  onModelMenuOpenChange: (open: boolean) => void
  onLoadModels: () => Promise<ChatMarginBriefModelOption[]> | void
  onSelectModelId: (modelId: string | null) => void
  onTriggerBrief: () => void
  onToggleCollapse: () => void
}

export function SessionMemoHead(props: SessionMemoHeadProps): React.JSX.Element {
  const {
    collapsed,
    models,
    preferredModelId,
    generating,
    modelMenuOpen,
    menuAlignLeft,
    menuOpenUpward,
    menuMaxHeightPx,
    createdDisplay,
    copy,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onLostPointerCapture,
    onDoubleClick,
    onModelMenuOpenChange,
    onLoadModels,
    onSelectModelId,
    onTriggerBrief,
    onToggleCollapse
  } = props

  const headTitle = buildMemoHeadTitle(copy.memoDragTitle, createdDisplay.detail)
  const collapseButton = (
    <button
      type="button"
      data-memo-collapse-btn="true"
      className="orca-cm-op-btn"
      onClick={(event) => {
        event.stopPropagation()
        onToggleCollapse()
      }}
    >
      {collapsed ? copy.memoExpand : copy.memoCollapse}
    </button>
  )

  return (
    <div
      className="orca-cm-memo-head"
      data-session-memo-head="true"
      title={headTitle}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onLostPointerCapture}
      onDoubleClick={onDoubleClick}
    >
      <span className="orca-cm-memo-title">{copy.memoTitle}</span>
      {collapsed ? (
        <div className="orca-cm-memo-ops">{collapseButton}</div>
      ) : (
        <div className="orca-cm-memo-head-right">
          {createdDisplay.state === 'ready' ? (
            <time
              className="orca-cm-memo-created"
              data-memo-created-at="true"
              data-memo-created-state="ready"
              dateTime={createdDisplay.isoDateTime ?? undefined}
              title={createdDisplay.detail ?? undefined}
              aria-label={createdDisplay.detail ?? undefined}
            >
              {createdDisplay.shortLabel}
            </time>
          ) : (
            <span
              className="orca-cm-memo-created"
              data-memo-created-at="true"
              data-memo-created-state={createdDisplay.state}
              title={createdDisplay.detail ?? undefined}
              aria-label={createdDisplay.detail ?? undefined}
              aria-hidden={createdDisplay.state === 'loading' ? true : undefined}
            >
              {createdDisplay.shortLabel}
            </span>
          )}
          <div className="orca-cm-memo-ops">
            <SessionMemoModelPicker
              models={models}
              preferredModelId={preferredModelId}
              generating={generating}
              open={modelMenuOpen}
              menuAlignLeft={menuAlignLeft}
              menuOpenUpward={menuOpenUpward}
              menuMaxHeightPx={menuMaxHeightPx}
              copy={copy}
              onOpenChange={onModelMenuOpenChange}
              onLoadModels={onLoadModels}
              onSelectModelId={onSelectModelId}
              onTriggerBrief={onTriggerBrief}
            />
            {collapseButton}
          </div>
        </div>
      )}
    </div>
  )
}
