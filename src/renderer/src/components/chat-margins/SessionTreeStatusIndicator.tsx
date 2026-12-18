import { Check } from 'lucide-react'
import { cn } from '@/lib/class-names'
import type { SessionLineageNodeStatus } from './chat-margins-contracts'

export function treeStatusColorVar(status: SessionLineageNodeStatus): string {
  switch (status) {
    case 'needs':
      return 'var(--k-tree-needs)'
    case 'failed':
      return 'var(--k-tree-failed)'
    case 'working':
      return 'var(--k-tree-working)'
    case 'done':
      return 'var(--k-tree-done)'
    case 'settled':
      return 'var(--k-tree-settled)'
    case 'idle':
      return 'var(--k-tree-idle)'
  }
}

export function SessionTreeStatusIndicator({
  status,
  className
}: {
  status: SessionLineageNodeStatus
  className?: string
}): React.JSX.Element {
  if (status === 'settled') {
    return (
      <Check
        size={11}
        strokeWidth={2.5}
        className={cn('orca-cm-sdot-check', className)}
        data-status-indicator="settled"
        aria-hidden="true"
      />
    )
  }
  return (
    <span
      className={cn('orca-cm-sdot', `is-${status}`, className)}
      data-status-indicator={status}
      aria-hidden="true"
    />
  )
}
