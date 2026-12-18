import { useForkPresence } from '@/components/fork-motion/use-fork-presence'
import '@/components/fork-motion/fork-motion.css'
import { Suspense, useLayoutEffect, useRef } from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { isFloatingWorkspaceKeyTarget } from '@/components/floating-terminal/workspace/floating-workspace-terminal-actions'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import {
  closeCanvas,
  readGlobalCanvasVisibility,
  subscribeCanvasOpen
} from './core/global-canvas-visibility-store'

const Workspace = lazyWithRetry(() => import('./GlobalCanvasWorkspace'), {
  reloadKey: 'global-canvas',
  canRecover: () => readGlobalCanvasVisibility().canvasOpen
})

export function GlobalCanvasOverlaySlot({
  canvasOpen,
  available,
  belowHeader
}: {
  canvasOpen: boolean
  available: boolean
  belowHeader: boolean
}): React.JSX.Element | null {
  const visible = canvasOpen && available
  const presence = useForkPresence(visible)
  const slot = useRef<HTMLDivElement>(null)
  const previousFocus = useRef<HTMLElement | null>(null)

  useLayoutEffect(() => {
    if (!available) {
      return
    }
    return subscribeCanvasOpen(() => {
      if (readGlobalCanvasVisibility().canvasOpen) {
        const active = document.activeElement
        previousFocus.current = active instanceof HTMLElement ? active : null
      }
    })
  }, [available])
  useLayoutEffect(() => {
    if (!available) {
      closeCanvas()
    }
    if (visible) {
      slot.current?.focus({ preventScroll: true })
      return
    }
    const previous = previousFocus.current
    previousFocus.current = null
    const active = document.activeElement
    if (
      previous?.isConnected &&
      !previous.closest('[inert], [hidden], [aria-hidden="true"]') &&
      (active === document.body ||
        active === null ||
        slot.current?.contains(active) ||
        active.matches('[data-global-canvas-toggle]'))
    ) {
      previous.focus({ preventScroll: true })
    }
  }, [available, visible])

  useLayoutEffect(() => {
    const escapeDuringLoad = (event: KeyboardEvent): void => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !isImeOwnedKeyboardEvent(event) &&
        !isFloatingWorkspaceKeyTarget(event.target) &&
        !slot.current?.querySelector('[data-global-canvas-board]') &&
        !hasVisibleOverlay()
      ) {
        event.preventDefault()
        closeCanvas()
      }
    }
    if (visible) {
      window.addEventListener('keydown', escapeDuringLoad)
      return () => window.removeEventListener('keydown', escapeDuringLoad)
    }
    return undefined
  }, [visible])

  return presence.present && available ? (
    <div
      className={`absolute inset-x-0 bottom-0 z-0 flex min-h-0 flex-col bg-background outline-none ${belowHeader ? 'top-(--app-header-height)' : 'top-0'}`}
      data-global-canvas-overlay=""
      data-paints-over-native-views=""
      data-fm-state={presence.state}
      inert={!visible}
      aria-hidden={!visible}
      ref={slot}
      tabIndex={-1}
    >
      <div
        className="orca-gc-overlay-content orca-fm-modal flex min-h-0 flex-1 flex-col"
        data-fm-state={presence.state}
        onAnimationEnd={presence.onAnimationEnd}
      >
        <RecoverableRenderErrorBoundary boundaryId="global-canvas" surface="overlay">
          <Suspense fallback={null}>
            <Workspace />
          </Suspense>
        </RecoverableRenderErrorBoundary>
      </div>
    </div>
  ) : null
}
