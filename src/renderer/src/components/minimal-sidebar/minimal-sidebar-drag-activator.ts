import type React from 'react'

export type MinimalSidebarDragActivator = {
  row: React.HTMLAttributes<HTMLElement>
  button: React.ComponentPropsWithRef<'button'>
}

const stopDragPropagation = (event: React.SyntheticEvent): void => event.stopPropagation()

export const minimalSidebarDragBoundary = {
  onPointerDown: stopDragPropagation,
  onMouseDown: stopDragPropagation,
  onTouchStart: stopDragPropagation
}
