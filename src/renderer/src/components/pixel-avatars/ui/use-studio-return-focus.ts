import { useCallback, useEffect, useState } from 'react'

function readReturnFocusTarget(): HTMLElement | null {
  if (typeof document === 'undefined') {
    return null
  }
  const active = document.activeElement
  return active instanceof HTMLElement &&
    active !== document.body &&
    active !== document.documentElement
    ? active
    : null
}

function isFocusableTarget(target: HTMLElement | null): target is HTMLElement {
  return Boolean(target && target.isConnected && !target.matches(':disabled'))
}

export function useStudioReturnFocus(): () => boolean {
  const [returnFocusTarget] = useState<HTMLElement | null>(readReturnFocusTarget)

  const restoreReturnFocus = useCallback((): boolean => {
    if (isFocusableTarget(returnFocusTarget)) {
      returnFocusTarget.focus({ preventScroll: true })
      return true
    }
    return false
  }, [returnFocusTarget])

  useEffect(() => {
    return () => {
      if (!returnFocusTarget) {
        return
      }
      const restoreIfLost = (): void => {
        const active = document.activeElement
        if (
          isFocusableTarget(returnFocusTarget) &&
          (active === null || active === document.body || active === document.documentElement)
        ) {
          returnFocusTarget.focus({ preventScroll: true })
        }
      }
      restoreIfLost()
      queueMicrotask(restoreIfLost)
    }
  }, [returnFocusTarget])

  return restoreReturnFocus
}
