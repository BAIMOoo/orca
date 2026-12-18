import { useEffect, useLayoutEffect, useRef } from 'react'

const TRANSIENT_MENU_SELECTOR =
  '[role="menu"], [role="menubar"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [data-slot="context-menu-content"], [data-slot="context-menu-sub-content"], [data-slot="dropdown-menu-content"], [data-slot="dropdown-menu-sub-content"]'

const OPEN_MENU_TRIGGER_SELECTOR =
  '[data-slot="context-menu-trigger"][data-state="open"], [data-slot="dropdown-menu-trigger"][data-state="open"], [aria-haspopup="menu"][aria-expanded="true"]'

const FOCUSABLE_SELECTOR =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

const CONTEXT_MENU_MAX_AGE_MS = 60_000

let trackerSubscribers = 0
let lastStableFocusElement: HTMLElement | null = null
let lastContextMenuTarget: { element: HTMLElement; recordedAt: number } | null = null

function isTransientMenuElement(element: Element | null): boolean {
  return element !== null && element.closest(TRANSIENT_MENU_SELECTOR) !== null
}

function isInsideStudioModal(element: Element | null): boolean {
  return element !== null && element.closest('[data-pa-modal]') !== null
}

function isPotentiallyFocusable(target: HTMLElement | null): target is HTMLElement {
  if (!target || !target.isConnected) {
    return false
  }
  if (target.matches(':disabled') || target.getAttribute('aria-disabled') === 'true') {
    return false
  }
  if (isTransientMenuElement(target) || isInsideStudioModal(target)) {
    return false
  }
  return target.closest('[inert], [hidden], [aria-hidden="true"]') === null
}

function resolveFocusableFromTrigger(trigger: HTMLElement | null): HTMLElement | null {
  if (!trigger || !trigger.isConnected || isInsideStudioModal(trigger)) {
    return null
  }
  if (trigger.matches(FOCUSABLE_SELECTOR) && isPotentiallyFocusable(trigger)) {
    return trigger
  }
  const primaryBotButton = trigger.querySelector<HTMLElement>('.orca-ms-bot-main')
  if (isPotentiallyFocusable(primaryBotButton)) {
    return primaryBotButton
  }
  for (const candidate of trigger.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)) {
    if (isPotentiallyFocusable(candidate)) {
      return candidate
    }
  }
  return null
}

function handleDocumentFocusIn(event: FocusEvent): void {
  const target = event.target
  if (
    target instanceof HTMLElement &&
    target !== document.body &&
    target !== document.documentElement &&
    !isTransientMenuElement(target) &&
    !isInsideStudioModal(target)
  ) {
    lastStableFocusElement = target
  }
}

function handleDocumentContextMenu(event: MouseEvent): void {
  const target = event.target
  if (!(target instanceof Element)) {
    return
  }
  const trigger = target.closest<HTMLElement>('[data-slot="context-menu-trigger"]')
  const focusable = resolveFocusableFromTrigger(trigger)
  if (focusable) {
    lastContextMenuTarget = { element: focusable, recordedAt: Date.now() }
  }
}

function subscribeStudioFocusTracker(): () => void {
  if (typeof document === 'undefined') {
    return () => {}
  }
  if (trackerSubscribers === 0) {
    document.addEventListener('focusin', handleDocumentFocusIn, true)
    document.addEventListener('contextmenu', handleDocumentContextMenu, true)
  }
  trackerSubscribers += 1
  return () => {
    trackerSubscribers = Math.max(0, trackerSubscribers - 1)
    if (trackerSubscribers === 0) {
      document.removeEventListener('focusin', handleDocumentFocusIn, true)
      document.removeEventListener('contextmenu', handleDocumentContextMenu, true)
    }
  }
}

export function captureStudioReturnFocusCandidates(): HTMLElement[] {
  if (typeof document === 'undefined') {
    return []
  }
  const candidates: HTMLElement[] = []
  const pushUnique = (element: HTMLElement | null): void => {
    if (
      element &&
      element.isConnected &&
      element !== document.body &&
      element !== document.documentElement &&
      !isTransientMenuElement(element) &&
      !isInsideStudioModal(element) &&
      !candidates.includes(element)
    ) {
      candidates.push(element)
    }
  }

  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const activeIsTransient =
    active === null ||
    active === document.body ||
    active === document.documentElement ||
    isTransientMenuElement(active) ||
    isInsideStudioModal(active)

  if (!activeIsTransient) {
    pushUnique(active)
  }

  for (const trigger of document.querySelectorAll<HTMLElement>(OPEN_MENU_TRIGGER_SELECTOR)) {
    pushUnique(resolveFocusableFromTrigger(trigger))
  }

  if (
    lastContextMenuTarget &&
    Date.now() - lastContextMenuTarget.recordedAt <= CONTEXT_MENU_MAX_AGE_MS
  ) {
    pushUnique(lastContextMenuTarget.element)
  }

  pushUnique(lastStableFocusElement)
  return candidates
}

function findStableSidebarFallback(botName?: string): HTMLElement | null {
  if (typeof document === 'undefined') {
    return null
  }
  const sidebar = document.querySelector<HTMLElement>('[data-minimal-sidebar]')
  if (!sidebar) {
    return null
  }
  if (botName) {
    for (const button of sidebar.querySelectorAll<HTMLElement>('.orca-ms-bot-main')) {
      if (button.textContent?.includes(botName) && isPotentiallyFocusable(button)) {
        return button
      }
    }
  }
  const activeBot = sidebar.querySelector<HTMLElement>('.orca-ms-bot-main[aria-current="page"]')
  if (isPotentiallyFocusable(activeBot)) {
    return activeBot
  }
  const firstBot = sidebar.querySelector<HTMLElement>('.orca-ms-bot-main')
  if (isPotentiallyFocusable(firstBot)) {
    return firstBot
  }
  for (const candidate of sidebar.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)) {
    if (isPotentiallyFocusable(candidate)) {
      return candidate
    }
  }
  return null
}

function tryFocusElement(target: HTMLElement | null): boolean {
  if (!isPotentiallyFocusable(target)) {
    return false
  }
  target.focus({ preventScroll: true })
  return document.activeElement === target
}

function hasActiveReplacementStudio(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.querySelector('[data-pa-modal]:not([inert])') !== null
  )
}

function isFocusLost(active: Element | null): boolean {
  return (
    active === null ||
    active === document.body ||
    active === document.documentElement ||
    !active.isConnected ||
    isTransientMenuElement(active) ||
    isInsideStudioModal(active)
  )
}

export function restoreStudioReturnFocus(
  candidates: readonly HTMLElement[],
  botName?: string
): boolean {
  if (hasActiveReplacementStudio()) {
    return false
  }
  for (const candidate of candidates) {
    if (tryFocusElement(candidate)) {
      return true
    }
  }
  return tryFocusElement(findStableSidebarFallback(botName))
}

export type StudioReturnFocusSnapshot = {
  readonly sessionKey: string
  readonly candidates: readonly HTMLElement[]
  readonly botName?: string
}

/**
 * Owns return-focus capture and post-exit restoration at the presence boundary so Radix Dialog's
 * child `hideOthers` cleanup has already cleared `aria-hidden` before we verify focus landing.
 */
export function useStudioReturnFocus(options: {
  readonly open: boolean
  readonly present: boolean
  readonly sessionKey: string
  readonly botName?: string
  readonly disabled?: boolean
}): void {
  const { open, present, sessionKey, botName, disabled = false } = options
  const snapshotRef = useRef<StudioReturnFocusSnapshot | null>(null)
  const pendingRestoreRef = useRef(false)
  const restoreSeqRef = useRef(0)

  useEffect(() => (disabled ? undefined : subscribeStudioFocusTracker()), [disabled])

  useLayoutEffect(() => {
    if (disabled || !open) {
      return
    }
    restoreSeqRef.current += 1
    pendingRestoreRef.current = true
    if (snapshotRef.current?.sessionKey !== sessionKey) {
      snapshotRef.current = {
        sessionKey,
        candidates: captureStudioReturnFocusCandidates(),
        botName
      }
    } else if (botName && snapshotRef.current.botName !== botName) {
      snapshotRef.current = { ...snapshotRef.current, botName }
    }
  }, [disabled, open, sessionKey, botName])

  useEffect(() => {
    if (disabled || open || present || !pendingRestoreRef.current) {
      return
    }
    pendingRestoreRef.current = false
    const snapshot = snapshotRef.current
    snapshotRef.current = null
    if (!snapshot) {
      return
    }
    const seq = ++restoreSeqRef.current
    const attemptRestore = (): boolean => {
      if (seq !== restoreSeqRef.current || hasActiveReplacementStudio()) {
        return false
      }
      if (!isFocusLost(document.activeElement)) {
        return true
      }
      return restoreStudioReturnFocus(snapshot.candidates, snapshot.botName)
    }
    if (!attemptRestore()) {
      queueMicrotask(() => {
        attemptRestore()
      })
    }
  }, [disabled, open, present])

  useEffect(
    () => () => {
      restoreSeqRef.current += 1
      if (disabled || !pendingRestoreRef.current) {
        return
      }
      pendingRestoreRef.current = false
      const snapshot = snapshotRef.current
      snapshotRef.current = null
      if (!snapshot) {
        return
      }
      const restoreOnUnmount = (): void => {
        if (!hasActiveReplacementStudio() && isFocusLost(document.activeElement)) {
          restoreStudioReturnFocus(snapshot.candidates, snapshot.botName)
        }
      }
      restoreOnUnmount()
      queueMicrotask(restoreOnUnmount)
    },
    [disabled]
  )
}
