import React, { Suspense, useCallback, useEffect, useRef } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { useForkPresence } from '@/components/fork-motion'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import {
  canFocusUsageDashboardReturnTarget,
  clearUsageDashboardReturnFocus,
  isUsageDashboardFocusLost,
  peekUsageDashboardReturnFocus,
  restoreUsageDashboardReturnFocus,
  useUsageDashboardStore
} from './usage-dashboard-store'

const UsageDashboardModal = lazy(() => import('./UsageDashboardModal'))

function loadUsageDashboardPrefetch() {
  return import('./data/controller-singleton')
}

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
 * against key auto-repeat, IME composition, and focused editable fields.
 */
export function shouldToggleUsageDashboardShortcut(
  event: KeyboardEvent,
  isMac: boolean = getShortcutPlatform() === 'darwin'
): boolean {
  if (event.repeat || event.defaultPrevented || isImeOwnedKeyboardEvent(event)) {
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

/** Root-hosted lazy modal with lightweight Ctrl/Cmd+Shift+U shortcut listener and close focus restore. */
export function UsageDashboardModalHost(): React.JSX.Element | null {
  const open = useUsageDashboardStore((s) => s.open)
  const { present, state: presenceState, onAnimationEnd } = useForkPresence(open)
  const modalMountedRef = useRef(false)
  const pendingRestoreRef = useRef(false)
  const restoreSeqRef = useRef(0)

  const handleModalMountChange = useCallback((mounted: boolean) => {
    modalMountedRef.current = mounted
  }, [])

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

  useEffect(() => {
    if (typeof window === 'undefined' || !window.api?.usageDashboard?.readReplicas) {
      return
    }
    let cancelled = false
    let cancelSchedule: (() => void) | null = null
    void loadUsageDashboardPrefetch().then((mod) => {
      if (!cancelled) {
        cancelSchedule = mod.scheduleIdleUsageDashboardPrefetch()
      }
    })
    return () => {
      cancelled = true
      cancelSchedule?.()
    }
  }, [])

  // Restore opener focus once exit settles (or immediately under reduced-motion / unresolved lazy chunk).
  useEffect(() => {
    if (open) {
      restoreSeqRef.current += 1
      pendingRestoreRef.current = true
      return
    }
    if (!pendingRestoreRef.current || (present && modalMountedRef.current)) {
      return
    }
    pendingRestoreRef.current = false
    const seq = ++restoreSeqRef.current
    if (!isUsageDashboardFocusLost(document.activeElement)) {
      clearUsageDashboardReturnFocus()
      return
    }
    const target = peekUsageDashboardReturnFocus()
    if (!target) {
      return
    }
    if (restoreUsageDashboardReturnFocus()) {
      return
    }
    queueMicrotask(() => {
      if (
        seq !== restoreSeqRef.current ||
        useUsageDashboardStore.getState().open ||
        !isUsageDashboardFocusLost(document.activeElement)
      ) {
        return
      }
      if (canFocusUsageDashboardReturnTarget(target)) {
        target.focus({ preventScroll: true })
      }
    })
  }, [open, present])

  useEffect(
    () => () => {
      restoreSeqRef.current += 1
      if (pendingRestoreRef.current && !useUsageDashboardStore.getState().open) {
        pendingRestoreRef.current = false
        restoreUsageDashboardReturnFocus()
      }
    },
    []
  )

  if (!present) {
    return null
  }

  return (
    <div
      className="contents"
      data-testid="usage-dashboard-modal-host"
      data-fm-state={presenceState}
    >
      <Suspense fallback={null}>
        <UsageDashboardModal
          presenceState={presenceState}
          onExitAnimationEnd={onAnimationEnd}
          onModalMountChange={handleModalMountChange}
        />
      </Suspense>
    </div>
  )
}
