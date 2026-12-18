import { useId, useRef } from 'react'
import type React from 'react'
import {
  FORK_SPRING_GENTLE,
  ForkMotionElement,
  ForkMotionLayoutGroup,
  ForkMotionProvider
} from '@/components/fork-motion'
import {
  readPrefersReducedMotion,
  usePrefersReducedMotion
} from '@/hooks/theme/usePrefersReducedMotion'
import { cn } from '@/lib/class-names'

const MotionSpan = ForkMotionElement.span

type SegmentedOption<T extends string> = {
  readonly value: T
  readonly label: React.ReactNode
}

export type UsageDashboardSegmentedControlProps<T extends string> = {
  readonly value: T
  readonly onChange: (value: T) => void
  readonly options: readonly SegmentedOption<T>[]
  readonly ariaLabel: string
}

export function UsageDashboardSegmentedControl<T extends string>({
  value,
  onChange,
  options,
  ariaLabel
}: UsageDashboardSegmentedControlProps<T>): React.JSX.Element {
  const groupId = useId()
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([])
  const prefersReducedMotion = usePrefersReducedMotion()
  const reduced = prefersReducedMotion || readPrefersReducedMotion()
  const activeIndex = options.findIndex((opt) => opt.value === value)
  const tabStopIndex = activeIndex !== -1 ? activeIndex : 0

  const moveSelection = (startIndex: number, step: 1 | -1 | 'first' | 'last'): void => {
    const count = options.length
    if (count === 0) {
      return
    }
    const nextIndex =
      step === 'first' ? 0 : step === 'last' ? count - 1 : (startIndex + step + count) % count
    const nextOption = options[nextIndex]
    if (!nextOption) {
      return
    }
    if (nextOption.value !== value) {
      onChange(nextOption.value)
    }
    buttonRefs.current[nextIndex]?.focus()
  }

  return (
    <ForkMotionProvider>
      <ForkMotionLayoutGroup id={groupId}>
        <div
          role="radiogroup"
          aria-label={ariaLabel}
          className="orca-ud-seg inline-flex items-center rounded-md border border-border bg-background/50 p-0.5"
        >
          {options.map((opt, index) => {
            const active = opt.value === value
            return (
              <button
                key={opt.value}
                ref={(el) => {
                  buttonRefs.current[index] = el
                }}
                type="button"
                role="radio"
                aria-checked={active}
                tabIndex={index === tabStopIndex ? 0 : -1}
                onClick={() => onChange(opt.value)}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                    event.preventDefault()
                    moveSelection(index, 1)
                  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                    event.preventDefault()
                    moveSelection(index, -1)
                  } else if (event.key === 'Home') {
                    event.preventDefault()
                    moveSelection(index, 'first')
                  } else if (event.key === 'End') {
                    event.preventDefault()
                    moveSelection(index, 'last')
                  }
                }}
                className={cn(
                  'orca-ud-seg-option relative rounded-sm px-2.5 py-0.5 text-center text-xs outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-reduce:transition-none',
                  active
                    ? 'font-medium text-accent-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {active ? (
                  <MotionSpan
                    layoutId={`${groupId}-thumb`}
                    data-slot="fork-motion-slider"
                    aria-hidden="true"
                    className="orca-ud-seg-thumb pointer-events-none absolute inset-0 rounded-sm bg-accent"
                    transition={reduced ? { duration: 0 } : FORK_SPRING_GENTLE}
                  />
                ) : null}
                <span className="relative z-1">{opt.label}</span>
              </button>
            )
          })}
        </div>
      </ForkMotionLayoutGroup>
    </ForkMotionProvider>
  )
}
