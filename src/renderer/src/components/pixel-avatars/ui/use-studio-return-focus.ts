import { useEffect, useId, useLayoutEffect, useRef } from 'react'

const POPUP_MENU_SELECTOR =
  '[role="menu"], [data-slot="context-menu-content"], [data-slot="context-menu-sub-content"], [data-slot="dropdown-menu-content"], [data-slot="dropdown-menu-sub-content"]'

const TRANSIENT_MENU_SELECTOR = `${POPUP_MENU_SELECTOR}, [role="menubar"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]`

const OPEN_MENU_TRIGGER_SELECTOR =
  '[data-slot="context-menu-trigger"][data-state="open"], [data-slot="dropdown-menu-trigger"][data-state="open"], [aria-haspopup="menu"][aria-expanded="true"]'

const FOCUSABLE_SELECTOR =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

const CONTEXT_MENU_MAX_AGE_MS = 60_000

type TrackedTarget = {
  readonly element: HTMLElement
  readonly seq: number
  readonly recordedAt: number
  claimedBy: string | null
}

type BotIdentity = { readonly botKey: string; readonly botId: string; readonly refKey: string }

let trackerSubscribers = 0
let interactionSeq = 0
let lastStableFocus: TrackedTarget | null = null
let lastContextMenuTarget: TrackedTarget | null = null

const isTransientOrModal = (el: Element | null): boolean =>
  el !== null &&
  (el.closest(TRANSIENT_MENU_SELECTOR) !== null || el.closest('[data-pa-modal]') !== null)

// Capture ignores temporary ancestor `aria-hidden="true"` imposed by an exiting Radix Dialog.
const isCapturableTarget = (target: HTMLElement | null): target is HTMLElement =>
  target !== null &&
  target.isConnected &&
  target !== document.body &&
  target !== document.documentElement &&
  !target.matches(':disabled') &&
  target.getAttribute('aria-disabled') !== 'true' &&
  !isTransientOrModal(target)

const isFocusableNow = (target: HTMLElement | null): target is HTMLElement =>
  isCapturableTarget(target) && target.closest('[inert], [hidden], [aria-hidden="true"]') === null

const isOpenMenuSurface = (surface: Element | null): boolean =>
  surface !== null &&
  surface.isConnected &&
  surface.getAttribute('data-state') !== 'closed' &&
  surface.closest('[data-state="closed"], [inert], [hidden]') === null

// Keep focus in an open menu (e.g. non-modal ContextMenu opened mid-exit) instead of dismissing it.
function hasActiveOpenMenuInteraction(active: Element | null): boolean {
  if (
    active?.isConnected &&
    isOpenMenuSurface(active.closest(`${POPUP_MENU_SELECTOR}, [role="menubar"]`))
  ) {
    return true
  }
  if (lastContextMenuTarget?.claimedBy === null) {
    return Array.from(document.querySelectorAll(POPUP_MENU_SELECTOR)).some(isOpenMenuSurface)
  }
  return false
}

const isFocusLost = (active: Element | null): boolean =>
  !hasActiveOpenMenuInteraction(active) &&
  (active === null ||
    active === document.body ||
    active === document.documentElement ||
    !active.isConnected ||
    isTransientOrModal(active))

const hasActiveReplacementStudio = (): boolean =>
  typeof document !== 'undefined' && document.querySelector('[data-pa-modal]:not([inert])') !== null

const trackTarget = (element: HTMLElement): TrackedTarget => ({
  element,
  seq: ++interactionSeq,
  recordedAt: Date.now(),
  claimedBy: null
})

function resolveTriggerAnchor(trigger: HTMLElement | null): HTMLElement | null {
  if (!trigger || !trigger.isConnected || isTransientOrModal(trigger)) {
    return null
  }
  if (trigger.matches(FOCUSABLE_SELECTOR) && isCapturableTarget(trigger)) {
    return trigger
  }
  const botButton = trigger.querySelector<HTMLElement>('.orca-ms-bot-main')
  return isCapturableTarget(botButton)
    ? botButton
    : (Array.from(trigger.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).find(
        isCapturableTarget
      ) ?? null)
}

function handleDocumentFocusIn(event: FocusEvent): void {
  if (event.target instanceof HTMLElement && isCapturableTarget(event.target)) {
    lastStableFocus = trackTarget(event.target)
  }
}

function handleDocumentContextMenu(event: MouseEvent): void {
  if (!(event.target instanceof Element) || isTransientOrModal(event.target)) {
    return
  }
  const trigger =
    event.target.closest<HTMLElement>('[data-slot="context-menu-trigger"]') ??
    event.target.closest<HTMLElement>('.orca-ms-bot-main')
  const anchor = resolveTriggerAnchor(trigger)
  if (anchor) {
    lastContextMenuTarget = trackTarget(anchor)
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
      lastStableFocus = null
      lastContextMenuTarget = null
    }
  }
}

function parseBotIdentity(sessionKey?: string): BotIdentity | null {
  const botKey = sessionKey?.includes(':') ? sessionKey.slice(sessionKey.indexOf(':') + 1) : ''
  if (!botKey) {
    return null
  }
  const hostSep =
    botKey.startsWith('ssh:') || botKey.startsWith('runtime:')
      ? botKey.indexOf(':', botKey.indexOf(':') + 1)
      : botKey.indexOf(':')
  if (hostSep > 0 && hostSep + 1 < botKey.length) {
    const botId = botKey.slice(hostSep + 1)
    return { botKey, botId, refKey: `${botKey.slice(0, hostSep)}\u0000${botId}` }
  }
  return { botKey, botId: botKey, refKey: botKey }
}

const readTracked = (
  entry: TrackedTarget | null,
  claimKey?: string,
  maxAgeMs?: number
): TrackedTarget | null =>
  entry &&
  isCapturableTarget(entry.element) &&
  (maxAgeMs === undefined || Date.now() - entry.recordedAt <= maxAgeMs) &&
  (entry.claimedBy === null || (claimKey !== undefined && entry.claimedBy === claimKey))
    ? entry
    : null

export function captureStudioReturnFocusCandidates(claimKey?: string): HTMLElement[] {
  if (typeof document === 'undefined') {
    return []
  }
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const activeCapturable = isCapturableTarget(active) ? active : null
  const freshMenu = readTracked(lastContextMenuTarget, claimKey, CONTEXT_MENU_MAX_AGE_MS)
  const freshFocus = readTracked(lastStableFocus, claimKey)
  const menuIsCurrent =
    freshMenu !== null &&
    (freshFocus === null ||
      freshMenu.seq >= freshFocus.seq ||
      freshMenu.element === freshFocus.element)

  let raw: HTMLElement[] = []
  if (!activeCapturable || menuIsCurrent) {
    raw = menuIsCurrent
      ? [freshMenu.element]
      : Array.from(document.querySelectorAll<HTMLElement>(OPEN_MENU_TRIGGER_SELECTOR))
          .map(resolveTriggerAnchor)
          .filter(isCapturableTarget)
    if (raw.length === 0) {
      raw = [activeCapturable, freshFocus?.element ?? null].filter(isCapturableTarget)
    }
  } else {
    raw = [activeCapturable]
  }

  // Bind pre-existing interactions to this session so later sessions never inherit stale triggers.
  if (claimKey !== undefined) {
    for (const entry of [lastContextMenuTarget, lastStableFocus]) {
      if (entry?.claimedBy === null) {
        entry.claimedBy = claimKey
      }
    }
  }
  return Array.from(new Set(raw))
}

function findBotSidebarAnchor(identity: BotIdentity | null): HTMLElement | null {
  const sidebar =
    typeof document !== 'undefined' && identity
      ? document.querySelector<HTMLElement>('[data-minimal-sidebar]')
      : null
  if (!sidebar || !identity) {
    return null
  }
  const byRef = Array.from(sidebar.querySelectorAll<HTMLElement>('[data-bot-conversations]'))
    .filter((el) => el.getAttribute('data-bot-conversations') === identity.refKey)
    .map((el) => el.previousElementSibling?.querySelector<HTMLElement>('.orca-ms-bot-main') ?? null)
    .find(isFocusableNow)
  if (byRef) {
    return byRef
  }
  const byAvatar = Array.from(sidebar.querySelectorAll<HTMLElement>('[data-pixel-avatar]'))
    .filter((el) => el.getAttribute('data-pixel-avatar') === identity.botId)
    .map((el) => el.closest<HTMLElement>('.orca-ms-bot-main, button'))
    .filter(isFocusableNow)
  return byAvatar.length === 1 ? byAvatar[0]! : null
}

function tryFocusElement(target: HTMLElement | null): boolean {
  if (!isFocusableNow(target)) {
    return false
  }
  target.focus({ preventScroll: true })
  return document.activeElement === target
}

export function restoreStudioReturnFocus(
  candidates: readonly HTMLElement[],
  sessionKey?: string
): boolean {
  return (
    !hasActiveReplacementStudio() &&
    (candidates.some((candidate) => tryFocusElement(candidate)) ||
      tryFocusElement(findBotSidebarAnchor(parseBotIdentity(sessionKey))))
  )
}

export type StudioReturnFocusSnapshot = {
  readonly sessionKey: string
  readonly botKey: string | null
  readonly candidates: readonly HTMLElement[]
}

function scheduleStudioRestore(
  snapshot: StudioReturnFocusSnapshot,
  isCancelled: () => boolean
): void {
  const attempt = (): boolean =>
    isCancelled() || hasActiveReplacementStudio() || !isFocusLost(document.activeElement)
      ? true
      : restoreStudioReturnFocus(snapshot.candidates, snapshot.sessionKey)
  if (!attempt()) {
    queueMicrotask(() => {
      attempt()
    })
  }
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
  const { open, present, sessionKey, disabled = false } = options
  const hostId = useId()
  const snapshotRef = useRef<StudioReturnFocusSnapshot | null>(null)
  const restoreSeqRef = useRef(0)

  useEffect(() => (disabled ? undefined : subscribeStudioFocusTracker()), [disabled])

  useLayoutEffect(() => {
    if (disabled || !open) {
      return
    }
    restoreSeqRef.current += 1
    const previous = snapshotRef.current
    if (previous?.sessionKey !== sessionKey) {
      const botKey = parseBotIdentity(sessionKey)?.botKey ?? null
      const captured = captureStudioReturnFocusCandidates(`${hostId}:${sessionKey}`)
      const candidates =
        captured.length > 0 || !previous || previous.botKey !== botKey
          ? captured
          : previous.candidates
      snapshotRef.current = { sessionKey, botKey, candidates }
    }
  }, [disabled, hostId, open, sessionKey])

  useEffect(() => {
    if (disabled || open || present || !snapshotRef.current) {
      return
    }
    const snapshot = snapshotRef.current
    snapshotRef.current = null
    const seq = ++restoreSeqRef.current
    scheduleStudioRestore(snapshot, () => seq !== restoreSeqRef.current)
  }, [disabled, open, present])

  useEffect(
    () => () => {
      restoreSeqRef.current += 1
      if (disabled || !snapshotRef.current) {
        return
      }
      const snapshot = snapshotRef.current
      snapshotRef.current = null
      scheduleStudioRestore(snapshot, () => false)
    },
    [disabled]
  )
}
