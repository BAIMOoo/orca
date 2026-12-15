import React from 'react'
import {
  ArrowLeft,
  LayoutGrid,
  Maximize2,
  Minus,
  Plus,
  Sparkles,
  StickyNote,
  Undo2
} from 'lucide-react'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { GlobalCanvasGroupingMode, GlobalCanvasScopeFilter } from './global-canvas-ui-types'

export type GlobalCanvasToolbarProps = {
  groupingMode: GlobalCanvasGroupingMode
  scopeFilter: GlobalCanvasScopeFilter
  zoom: number
  isOverview: boolean
  attentionCount: number
  canUndoArrange: boolean
  onChangeGroupingMode: (mode: GlobalCanvasGroupingMode) => void
  onChangeScopeFilter: (scope: GlobalCanvasScopeFilter) => void
  onJumpNextAttention: () => void
  onAddNote: () => void
  onArrange: () => void
  onUndoArrange: () => void
  onZoomOut: () => void
  onZoomReset: () => void
  onZoomIn: () => void
  onFitView: () => void
  onCloseCanvas: () => void
}

export const GlobalCanvasToolbar = React.memo(function GlobalCanvasToolbar({
  groupingMode,
  scopeFilter,
  zoom,
  isOverview,
  attentionCount,
  canUndoArrange,
  onChangeGroupingMode,
  onChangeScopeFilter,
  onJumpNextAttention,
  onAddNote,
  onArrange,
  onUndoArrange,
  onZoomOut,
  onZoomReset,
  onZoomIn,
  onFitView,
  onCloseCanvas
}: GlobalCanvasToolbarProps): React.JSX.Element {
  const t = useTranslate()
  const zoomPercent = Math.round(zoom * 100)

  return (
    <header
      className="orca-gc-toolbar"
      aria-label={t('globalCanvas.toolbarAria', 'Global Canvas controls')}
    >
      <div className="orca-gc-toolbar-group">
        <div className="orca-gc-brand">
          <LayoutGrid className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{t('globalCanvas.title', 'Global Canvas')}</span>
        </div>

        {isOverview ? (
          <span className="orca-gc-lod-pill" data-overview-badge="">
            {t('globalCanvas.overviewBadge', 'Overview')}
          </span>
        ) : null}

        <div
          className="orca-gc-seg"
          role="group"
          aria-label={t('globalCanvas.groupingAria', 'Grouping view')}
        >
          <button
            type="button"
            className={cn('orca-gc-seg-btn', groupingMode === 'host' && 'is-active')}
            aria-pressed={groupingMode === 'host'}
            onClick={() => onChangeGroupingMode('host')}
          >
            {t('globalCanvas.groupByHost', 'By computer')}
          </button>
          <button
            type="button"
            className={cn('orca-gc-seg-btn', groupingMode === 'project' && 'is-active')}
            aria-pressed={groupingMode === 'project'}
            onClick={() => onChangeGroupingMode('project')}
          >
            {t('globalCanvas.groupByProject', 'By project / Bot')}
          </button>
        </div>

        <div
          className="orca-gc-seg"
          role="group"
          aria-label={t('globalCanvas.scopeAria', 'Canvas scope')}
        >
          <button
            type="button"
            className={cn('orca-gc-seg-btn', scopeFilter === 'active' && 'is-active')}
            aria-pressed={scopeFilter === 'active'}
            onClick={() => onChangeScopeFilter('active')}
          >
            {t('globalCanvas.scopeActive', 'Active')}
          </button>
          <button
            type="button"
            className={cn('orca-gc-seg-btn', scopeFilter === '7d' && 'is-active')}
            aria-pressed={scopeFilter === '7d'}
            onClick={() => onChangeScopeFilter('7d')}
          >
            {t('globalCanvas.scope7d', 'Last 7 days')}
          </button>
          <button
            type="button"
            className={cn('orca-gc-seg-btn', scopeFilter === 'with_settled' && 'is-active')}
            aria-pressed={scopeFilter === 'with_settled'}
            onClick={() => onChangeScopeFilter('with_settled')}
          >
            {t('globalCanvas.scopeWithSettled', 'Include settled')}
          </button>
        </div>
      </div>

      <div className="orca-gc-toolbar-group">
        <button
          type="button"
          className={cn('orca-gc-btn', attentionCount > 0 && 'is-attention')}
          data-next-attention-btn=""
          disabled={attentionCount === 0}
          onClick={onJumpNextAttention}
        >
          <span aria-hidden="true" className="orca-gc-dot is-needs-you" />
          <span>{t('globalCanvas.jumpNextAttention', 'Next needing attention')}</span>
          <span className="orca-gc-count-pill" data-attention-count="">
            {attentionCount}
          </span>
        </button>

        <button type="button" className="orca-gc-btn" data-add-note-btn="" onClick={onAddNote}>
          <StickyNote className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{t('globalCanvas.addNote', '+ Note')}</span>
        </button>

        <button type="button" className="orca-gc-btn" data-arrange-btn="" onClick={onArrange}>
          <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{t('globalCanvas.arrange', 'Arrange')}</span>
        </button>

        <button
          type="button"
          className={cn('orca-gc-btn', canUndoArrange && 'is-undo-ready')}
          data-undo-arrange-btn=""
          disabled={!canUndoArrange}
          onClick={onUndoArrange}
        >
          <Undo2 className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{t('globalCanvas.undoArrange', 'Undo arrange')}</span>
        </button>

        <div
          className="orca-gc-seg"
          role="group"
          aria-label={t('globalCanvas.zoomControlsAria', 'Zoom controls')}
        >
          <button
            type="button"
            className="orca-gc-seg-btn"
            aria-label={t('globalCanvas.zoomOut', 'Zoom out')}
            onClick={onZoomOut}
          >
            <Minus className="size-3 shrink-0" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="orca-gc-seg-btn"
            data-zoom-reset-btn=""
            aria-label={t('globalCanvas.zoomReset', 'Reset zoom to 100%')}
            onClick={onZoomReset}
          >
            {`${zoomPercent}%`}
          </button>
          <button
            type="button"
            className="orca-gc-seg-btn"
            aria-label={t('globalCanvas.zoomIn', 'Zoom in')}
            onClick={onZoomIn}
          >
            <Plus className="size-3 shrink-0" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="orca-gc-seg-btn"
            data-zoom-fit-btn=""
            onClick={onFitView}
          >
            <Maximize2 className="size-3 shrink-0" aria-hidden="true" />
            <span>{t('globalCanvas.zoomFit', 'Fit')}</span>
          </button>
        </div>

        <button
          type="button"
          className="orca-gc-btn"
          data-close-canvas-btn=""
          onClick={onCloseCanvas}
        >
          <ArrowLeft className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{t('globalCanvas.backToChat', 'Back to chat')}</span>
          <ShortcutKeyCombo keys={['Esc']} size="compact" />
        </button>
      </div>
    </header>
  )
})
