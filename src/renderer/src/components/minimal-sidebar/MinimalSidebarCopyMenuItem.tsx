import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { CopyFeedbackIcon } from '@/components/fork-motion'
import { ContextMenu, ContextMenuItem } from '@/components/ui/context-menu'
import {
  readPrefersReducedMotion,
  usePrefersReducedMotion
} from '@/hooks/theme/usePrefersReducedMotion'

export const COPY_CONFIRM_HOLD_MS = 360

const MenuCloseContext = createContext<(() => void) | null>(null)

/** Controlled ContextMenu root that exposes a clean close trigger for copy-confirm hold. */
export function MinimalSidebarContextMenuRoot({
  children
}: {
  children: React.ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const closeMenu = useCallback(() => setOpen(false), [])
  return (
    <MenuCloseContext.Provider value={closeMenu}>
      <ContextMenu open={open} onOpenChange={setOpen}>
        {children}
      </ContextMenu>
    </MenuCloseContext.Provider>
  )
}

export function MinimalSidebarCopyMenuItem({
  label,
  disabled = false,
  onCopy
}: {
  label: string
  disabled?: boolean
  onCopy: () => boolean | void
}): React.JSX.Element {
  const prefersReduced = usePrefersReducedMotion()
  const closeMenu = useContext(MenuCloseContext)
  const itemRef = useRef<HTMLDivElement | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) {
      return
    }
    const timer = window.setTimeout(() => {
      setCopied(false)
      if (closeMenu) {
        closeMenu()
      } else {
        const target = itemRef.current ?? document
        target.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        )
      }
    }, COPY_CONFIRM_HOLD_MS)
    return () => window.clearTimeout(timer)
  }, [closeMenu, copied])

  return (
    <ContextMenuItem
      ref={itemRef}
      disabled={disabled}
      onSelect={(event) => {
        if (copied) {
          event.preventDefault()
          return
        }
        const result = onCopy()
        if (result === false) {
          return
        }
        if (prefersReduced || readPrefersReducedMotion()) {
          return
        }
        event.preventDefault()
        setCopied(true)
      }}
    >
      <CopyFeedbackIcon copied={copied} className="size-3.5" />
      {label}
    </ContextMenuItem>
  )
}
