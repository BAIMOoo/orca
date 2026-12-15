import React from 'react'
import { LayoutGrid } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { keepPaneFocusPressProps } from '@/lib/overlay-interaction/focus-keeping-press'
import type { GlobalCanvasTitlebarToggleProps } from './global-canvas-ui-types'

export const GlobalCanvasTitlebarToggle = React.memo(function GlobalCanvasTitlebarToggle({
  active,
  onToggle,
  className
}: GlobalCanvasTitlebarToggleProps): React.JSX.Element {
  const t = useTranslate()
  const shortLabel = t('globalCanvas.canvasShort', 'Canvas')
  const toggleAria = active
    ? t('globalCanvas.titlebarReturnToChat', 'Return to conversation')
    : t('globalCanvas.titlebarOpenCanvas', 'Open Global Canvas')

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className={cn(
            'sidebar-toggle sidebar-toggle-compact gap-1 px-1.5',
            active && 'text-foreground',
            className
          )}
          data-global-canvas-toggle=""
          aria-pressed={active}
          aria-label={toggleAria}
          onClick={onToggle}
          {...keepPaneFocusPressProps}
        >
          <LayoutGrid className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="text-2xs leading-none font-medium">{shortLabel}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        {toggleAria}
      </TooltipContent>
    </Tooltip>
  )
})
