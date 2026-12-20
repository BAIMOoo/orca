import React from 'react'
import { ChevronRight } from 'lucide-react'
import { MinimalSidebarCollapse } from './MinimalSidebarCollapse'
import { cn } from '@/lib/class-names'

export const MinimalSidebarBottomDrawer = React.memo(function MinimalSidebarBottomDrawer({
  title,
  count,
  open,
  inert = false,
  icon,
  emptyText,
  dropRef,
  dropHint,
  onToggle,
  onScroll,
  onMouseLeave,
  children
}: {
  title: string
  count: number
  open: boolean
  inert?: boolean
  icon: React.ReactNode
  emptyText: string
  dropRef?: React.Ref<HTMLElement>
  dropHint?: { tone: string; label: string } | null
  onToggle: () => void
  onScroll: () => void
  onMouseLeave: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section
      ref={dropRef}
      className={cn('orca-ms-drawer', open && 'is-open')}
      aria-label={title}
      aria-hidden={inert || undefined}
      inert={inert || undefined}
      data-drop-tone={dropHint?.tone}
    >
      <button type="button" className="orca-ms-drawer-hd" aria-expanded={open} onClick={onToggle}>
        <span className="orca-ms-drawer-hd-left">
          <ChevronRight aria-hidden="true" className={cn('orca-ms-chev', open && 'is-open')} />
          <span aria-hidden="true" className="orca-ms-drawer-icon">
            {icon}
          </span>
          <span className="orca-ms-drawer-title">{title}</span>
        </span>
        {dropHint ? (
          <span className={cn('orca-ms-drop-hint', dropHint.tone)} title={dropHint.label}>
            {dropHint.label}
          </span>
        ) : (
          <span className="orca-ms-sec-pill">{count}</span>
        )}
      </button>

      <MinimalSidebarCollapse open={open} unmountOnExit>
        <div
          className="orca-ms-drawer-body scrollbar-sleek"
          onScroll={onScroll}
          onMouseLeave={onMouseLeave}
        >
          {count > 0 ? children : <div className="orca-ms-empty">{emptyText}</div>}
        </div>
      </MinimalSidebarCollapse>
    </section>
  )
})
