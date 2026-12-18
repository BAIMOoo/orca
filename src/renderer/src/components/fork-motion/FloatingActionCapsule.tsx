import { ArrowUpToLine, Search } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { cn } from '@/lib/class-names'
import { FORK_DURATION_ENTER_MS, FORK_DURATION_EXIT_MS } from './motion-tokens'
import { useForkRafTween } from './use-fork-raf-tween'
import './fork-motion.css'

export type FloatingActionCapsuleProps = {
  query: string
  onQueryChange: (query: string) => void
  onScrollToTop: () => void
  searchLabel: string
  scrollToTopLabel: string
  placeholder?: string
  className?: string
}

export function FloatingActionCapsule({
  query,
  onQueryChange,
  onScrollToTop,
  searchLabel,
  scrollToTopLabel,
  placeholder,
  className
}: FloatingActionCapsuleProps) {
  const [expanded, setExpanded] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const searchButton = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const fromWidth = useRef<number | null>(null)
  const inputId = useId()
  const { start, cancel } = useForkRafTween()
  const reduced = usePrefersReducedMotion()

  function changeExpanded(next: boolean) {
    if (next === expanded) {
      return
    }
    fromWidth.current = root.current?.getBoundingClientRect().width ?? null
    setExpanded(next)
  }

  function preserveActionFocus(event: PointerEvent<HTMLButtonElement>) {
    // Keep the input mounted until the pointer click is delivered, even on non-focusing buttons.
    if (expanded && event.button === 0 && root.current?.contains(document.activeElement)) {
      event.preventDefault()
    }
  }

  useLayoutEffect(() => {
    const element = root.current
    const from = fromWidth.current
    fromWidth.current = null
    if (!element || from === null) {
      return
    }

    element.style.width = ''
    const to = element.getBoundingClientRect().width
    if (from > 0 && to > 0 && !reduced) {
      element.style.width = `${from}px`
      start({
        from,
        to,
        durationMs: expanded ? FORK_DURATION_ENTER_MS : FORK_DURATION_EXIT_MS,
        onUpdate: (width) => {
          element.style.width = `${width}px`
        },
        onComplete: () => {
          element.style.width = ''
        }
      })
    }
    if (expanded) {
      input.current?.focus({ preventScroll: true })
    }
    return () => {
      cancel()
      element.style.width = ''
    }
  }, [expanded, reduced, start, cancel])

  return (
    <TooltipProvider>
      <div
        ref={root}
        className={cn(
          'orca-fm-capsule rounded-full border border-border bg-card shadow-floating',
          className
        )}
        onBlur={(event) => {
          const next = event.relatedTarget
          if (expanded && !query && (!(next instanceof Node) || !root.current?.contains(next))) {
            changeExpanded(false)
          }
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && expanded && !event.nativeEvent.isComposing) {
            event.preventDefault()
            event.stopPropagation()
            onQueryChange('')
            changeExpanded(false)
            searchButton.current?.focus({ preventScroll: true })
          }
        }}
      >
        <div className="orca-fm-capsule-inner">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                ref={searchButton}
                type="button"
                variant="ghost-muted"
                size="icon-round-compact"
                aria-label={searchLabel}
                aria-expanded={expanded}
                aria-controls={expanded ? inputId : undefined}
                onPointerDown={preserveActionFocus}
                onClick={() => {
                  if (!expanded) {
                    changeExpanded(true)
                  } else {
                    onQueryChange('')
                    changeExpanded(false)
                  }
                }}
              >
                <Search strokeWidth={1.5} className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{searchLabel}</TooltipContent>
          </Tooltip>
          {expanded && (
            <Input
              ref={input}
              id={inputId}
              aria-label={searchLabel}
              placeholder={placeholder}
              value={query}
              surface="embedded"
              className="w-40 shrink-0"
              onChange={(event) => onQueryChange(event.target.value)}
            />
          )}
          <span className="orca-fm-capsule-separator" aria-hidden="true" />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost-muted"
                size="icon-round-compact"
                aria-label={scrollToTopLabel}
                onPointerDown={preserveActionFocus}
                onClick={onScrollToTop}
              >
                <ArrowUpToLine strokeWidth={1.5} className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{scrollToTopLabel}</TooltipContent>
          </Tooltip>
        </div>
      </div>
    </TooltipProvider>
  )
}
