import { useState, type ReactNode, type RefObject } from 'react'
import { useForkPresence } from '@/components/fork-motion/use-fork-presence'
import '@/components/fork-motion/fork-motion.css'
import { cn } from '@/lib/class-names'
import type { ChatMarginFloatingRect } from './chat-margins-prefs'

export function SessionTreeFloatingFrame({
  panelRef,
  open,
  rect,
  interacting,
  maximized,
  pinned,
  wide,
  label,
  onClose,
  children
}: {
  panelRef: RefObject<HTMLElement | null>
  open: boolean
  rect: ChatMarginFloatingRect
  interacting: boolean
  maximized: boolean
  pinned: boolean
  wide: boolean
  label: string
  onClose: () => void
  children: ReactNode
}) {
  const presence = useForkPresence(open)
  const [lastRect, setLastRect] = useState(rect)
  if (
    open &&
    (lastRect.left !== rect.left ||
      lastRect.top !== rect.top ||
      lastRect.width !== rect.width ||
      lastRect.height !== rect.height)
  ) {
    setLastRect(rect)
  }
  if (!presence.present) {
    return null
  }
  return (
    <section
      ref={panelRef}
      className={cn(
        'orca-cm-tree-float orca-fm-overlay',
        interacting && 'is-interacting',
        maximized && 'is-maximized'
      )}
      style={open ? rect : lastRect}
      data-fm-state={presence.state}
      inert={!open}
      aria-hidden={!open}
      onAnimationEnd={presence.onAnimationEnd}
      aria-label={label}
      data-session-tree-panel={open ? 'floating' : undefined}
      data-tree-mode={wide ? 'wide' : 'narrow'}
      data-tree-pinned={pinned ? 'true' : 'false'}
      data-tree-maximized={maximized ? 'true' : 'false'}
      data-native-chat-typing-redirect-ignore="true"
      onKeyDown={(event) => {
        if (
          open &&
          event.key === 'Escape' &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing
        ) {
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }
      }}
    >
      {children}
    </section>
  )
}
