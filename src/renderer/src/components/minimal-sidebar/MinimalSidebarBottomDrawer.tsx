import React from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/class-names'

export const MinimalSidebarBottomDrawer = React.memo(function MinimalSidebarBottomDrawer({
  title,
  count,
  open,
  icon,
  emptyText,
  onToggle,
  onScroll,
  onMouseLeave,
  children
}: {
  title: string
  count: number
  open: boolean
  icon: React.ReactNode
  emptyText: string
  onToggle: () => void
  onScroll: () => void
  onMouseLeave: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className={cn('orca-ms-drawer', open && 'is-open')} aria-label={title}>
      <button type="button" className="orca-ms-drawer-hd" aria-expanded={open} onClick={onToggle}>
        <span className="orca-ms-drawer-hd-left">
          <ChevronRight aria-hidden="true" className={cn('orca-ms-chev', open && 'is-open')} />
          <span aria-hidden="true" className="orca-ms-drawer-icon">
            {icon}
          </span>
          <span className="orca-ms-drawer-title">{title}</span>
        </span>
        <span className="orca-ms-sec-pill">{count}</span>
      </button>

      {open ? (
        <div
          className="orca-ms-drawer-body scrollbar-sleek"
          onScroll={onScroll}
          onMouseLeave={onMouseLeave}
        >
          {count > 0 ? children : <div className="orca-ms-empty">{emptyText}</div>}
        </div>
      ) : null}
    </section>
  )
})
