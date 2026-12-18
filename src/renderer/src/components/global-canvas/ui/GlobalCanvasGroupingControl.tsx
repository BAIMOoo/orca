import { useId } from 'react'
import {
  ForkMotionElement,
  ForkMotionLayoutGroup,
  ForkMotionProvider
} from '@/components/fork-motion/ForkMotionProvider'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { GlobalCanvasGroupingMode } from './global-canvas-ui-types'

const MotionSpan = ForkMotionElement.span

export function GlobalCanvasGroupingControl({
  mode,
  onChange
}: {
  mode: GlobalCanvasGroupingMode
  onChange: (mode: GlobalCanvasGroupingMode) => void
}) {
  const t = useTranslate()
  const scope = useId()
  const reduced = usePrefersReducedMotion()
  const choices = [
    { id: 'host', label: t('globalCanvas.groupByHost', 'By computer') },
    { id: 'project', label: t('globalCanvas.groupByProject', 'By project / Bot') }
  ] as const
  return (
    <ForkMotionProvider>
      <ForkMotionLayoutGroup id={scope}>
        <div
          className="orca-gc-seg orca-gc-grouping-seg"
          role="group"
          aria-label={t('globalCanvas.groupingAria', 'Grouping view')}
        >
          {choices.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              className={cn('orca-gc-seg-btn', mode === id && 'is-active')}
              aria-pressed={mode === id}
              onClick={() => onChange(id)}
            >
              {mode === id && (
                <MotionSpan
                  className="orca-gc-grouping-thumb"
                  layoutId="grouping-thumb"
                  layoutDependency={mode}
                  initial={false}
                  aria-hidden="true"
                  transition={reduced ? { duration: 0 } : undefined}
                />
              )}
              {label}
            </button>
          ))}
        </div>
      </ForkMotionLayoutGroup>
    </ForkMotionProvider>
  )
}
