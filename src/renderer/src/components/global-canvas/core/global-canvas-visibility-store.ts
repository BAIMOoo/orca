import { useSyncExternalStore } from 'react'

type CanvasFocusJump = { rowKey: string }
type GlobalCanvasVisibility = {
  canvasOpen: boolean
  pendingFocusJump: CanvasFocusJump | null
  focusJumpSeq: number
}

let state: GlobalCanvasVisibility = { canvasOpen: false, pendingFocusJump: null, focusJumpSeq: 0 }
const listeners = new Set<() => void>()

export function readGlobalCanvasVisibility(): GlobalCanvasVisibility {
  return state
}

export function subscribeGlobalCanvasVisibility(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function readCanvasOpen(): boolean {
  return state.canvasOpen
}

export function subscribeCanvasOpen(listener: () => void): () => void {
  let open = readCanvasOpen()
  return subscribeGlobalCanvasVisibility(() => {
    if (open !== state.canvasOpen) {
      open = state.canvasOpen
      listener()
    }
  })
}

const skipSubscription = (): (() => void) => () => {}
const readClosed = (): boolean => false

export function useCanvasOpen(enabled = true): boolean {
  const getSnapshot = enabled ? readCanvasOpen : readClosed
  return useSyncExternalStore(
    enabled ? subscribeCanvasOpen : skipSubscription,
    getSnapshot,
    getSnapshot
  )
}

export function useGlobalCanvasVisibility(): GlobalCanvasVisibility {
  return useSyncExternalStore(
    subscribeGlobalCanvasVisibility,
    readGlobalCanvasVisibility,
    readGlobalCanvasVisibility
  )
}

function publish(next: GlobalCanvasVisibility): void {
  state = next
  for (const listener of listeners) {
    listener()
  }
}

export function setCanvasOpen(canvasOpen: boolean): void {
  if (canvasOpen !== state.canvasOpen) {
    publish({ ...state, canvasOpen, pendingFocusJump: null })
  }
}

export function toggleCanvas(): void {
  setCanvasOpen(!state.canvasOpen)
}

export function closeCanvas(): void {
  setCanvasOpen(false)
}

export function requestCanvasFocusJump(rowKey: string): void {
  if (state.canvasOpen) {
    publish({ ...state, pendingFocusJump: { rowKey }, focusJumpSeq: state.focusJumpSeq + 1 })
  }
}

export function clearCanvasFocusJump(seq: number): void {
  if (state.pendingFocusJump && state.focusJumpSeq === seq) {
    publish({ ...state, pendingFocusJump: null })
  }
}
