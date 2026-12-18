import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

export function GlobalCanvasStageChrome({ empty, hasTray }: { empty: boolean; hasTray: boolean }) {
  const t = useTranslate()
  return (
    <>
      {empty ? (
        <div className="orca-gc-empty-stage" data-canvas-empty="">
          {t(
            'globalCanvas.emptyStage',
            'No sessions in this scope. Switch scope above or add a note.'
          )}
        </div>
      ) : null}

      <div className={cn('orca-gc-legend', hasTray && 'is-raised')} aria-hidden="true">
        <span className="orca-gc-legend-item">
          <span className="orca-gc-line-solid" />
          <span>{t('globalCanvas.legendSameHost', 'Same-host link')}</span>
        </span>
        <span className="orca-gc-legend-item">
          <span className="orca-gc-line-dashed" />
          <span>{t('globalCanvas.legendCrossHost', 'Cross-host dispatch')}</span>
        </span>
        <span>{t('globalCanvas.legendHint', 'Drag canvas to pan · Scroll to zoom')}</span>
      </div>
    </>
  )
}
