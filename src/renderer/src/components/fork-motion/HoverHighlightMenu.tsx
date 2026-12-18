import { m, AnimatePresence, LayoutGroup } from 'motion/react'
import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { cn } from '@/lib/class-names'
import { ForkMotionProvider } from './ForkMotionProvider'
import { FORK_DURATION_EXIT_MS, FORK_EASE_OUT, FORK_SPRING_GENTLE } from './motion-tokens'

export type HoverHighlightItem = {
  id: string
  label: ReactNode
  disabled?: boolean
}

export type HoverHighlightMenuProps = {
  items: readonly HoverHighlightItem[]
  onSelect: (id: string) => void
  className?: string
}

/** Shared layout highlighting for short menus only. Avoid using it for long lists. */
export function HoverHighlightMenu({ items, onSelect, className }: HoverHighlightMenuProps) {
  const scope = useId()
  const [active, setActive] = useState<string | null>(null)
  const reduced = usePrefersReducedMotion()
  return (
    <ForkMotionProvider>
      <LayoutGroup id={scope}>
        <div
          className={cn('flex flex-col gap-0.5', className)}
          onPointerLeave={() => setActive(null)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) {
              setActive(null)
            }
          }}
        >
          {items.map(({ id, label, disabled }) => (
            <button
              key={id}
              type="button"
              disabled={disabled}
              className="relative flex h-8 cursor-pointer items-center rounded-md px-2 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
              onPointerEnter={() => setActive(disabled ? null : id)}
              onFocus={() => setActive(id)}
              onClick={() => onSelect(id)}
            >
              <AnimatePresence initial={false}>
                {!disabled && active === id && (
                  <m.span
                    key="highlight"
                    layoutId={`${scope}-highlight`}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-md bg-accent"
                    initial={false}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={
                      reduced
                        ? { duration: 0 }
                        : {
                            layout: FORK_SPRING_GENTLE,
                            opacity: { duration: FORK_DURATION_EXIT_MS / 1000, ease: FORK_EASE_OUT }
                          }
                    }
                  />
                )}
              </AnimatePresence>
              <span className="relative">{label}</span>
            </button>
          ))}
        </div>
      </LayoutGroup>
    </ForkMotionProvider>
  )
}
