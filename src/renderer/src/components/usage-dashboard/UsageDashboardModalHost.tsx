import React, { Suspense, useEffect } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { useUsageDashboardStore } from './usage-dashboard-store'

const UsageDashboardModal = lazy(() => import('./UsageDashboardModal'))

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true
  }
  if (target.isContentEditable || target.getAttribute('contenteditable') === 'true') {
    return true
  }
  return target.closest('[contenteditable="true"], [role="textbox"]') !== null
}

/**
 * Matches Ctrl+Shift+U (Windows/Linux) or Cmd+Shift+U (macOS) while guarding
 * against IME composition and focused editable fields.
 */
export function shouldToggleUsageDashboardShortcut(
  event: KeyboardEvent,
  isMac: boolean = getShortcutPlatform() === 'darwin'
): boolean {
  if (event.defaultPrevented || isImeOwnedKeyboardEvent(event)) {
    return false
  }
  if (!event.shiftKey || event.altKey) {
    return false
  }
  const hasPrimaryModifier = isMac
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey
  if (!hasPrimaryModifier) {
    return false
  }
  const matchesKey = event.key.toLowerCase() === 'u' || event.code === 'KeyU'
  if (!matchesKey) {
    return false
  }
  if (isEditableElement(event.target) || isEditableElement(document.activeElement)) {
    return false
  }
  return true
}

export function getUsageDashboardShortcutLabel(
  isMac: boolean = getShortcutPlatform() === 'darwin'
): string {
  return isMac ? '⌘⇧U' : 'Ctrl+Shift+U'
}

/** Root-hosted lazy modal with lightweight Ctrl/Cmd+Shift+U shortcut listener. */
export function UsageDashboardModalHost(): React.JSX.Element | null {
  const open = useUsageDashboardStore((s) => s.open)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!shouldToggleUsageDashboardShortcut(event)) {
        return
      }
      event.preventDefault()
      useUsageDashboardStore.getState().toggleDashboard()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  if (!open) {
    return null
  }

  return (
    <Suspense fallback={null}>
      <UsageDashboardModal />
    </Suspense>
  )
}
