import { useSyncExternalStore } from 'react'

type CanvasFocusJump = { rowKey: string }
type GlobalCanvasVisibility = { canvasOpen: boolean; pendingFocusJump: CanvasFocusJump | null }

let state: GlobalCanvasVisibility = { canvasOpen: false, pendingFocusJump: null }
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

export function useCanvasOpen(): boolean {
  return useSyncExternalStore(subscribeCanvasOpen, readCanvasOpen, readCanvasOpen)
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
    publish({ canvasOpen, pendingFocusJump: null })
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
    publish({ ...state, pendingFocusJump: { rowKey } })
  }
}

export function clearCanvasFocusJump(request = state.pendingFocusJump): void {
  if (request && state.pendingFocusJump === request) {
    publish({ ...state, pendingFocusJump: null })
  }
}
