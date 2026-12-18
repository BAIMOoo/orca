import React, { useEffect, useState } from 'react'
import { CopyFeedbackIcon } from '@/components/fork-motion'
import { ContextMenuItem } from '@/components/ui/context-menu'

const COPY_FEEDBACK_DURATION_MS = 1400

export function MinimalSidebarCopyMenuItem({
  label,
  disabled = false,
  onCopy
}: {
  label: string
  disabled?: boolean
  onCopy: () => void
}): React.JSX.Element {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) {
      return
    }
    const timer = window.setTimeout(() => setCopied(false), COPY_FEEDBACK_DURATION_MS)
    return () => window.clearTimeout(timer)
  }, [copied])

  return (
    <ContextMenuItem
      disabled={disabled}
      onSelect={() => {
        onCopy()
        setCopied(true)
      }}
    >
      <CopyFeedbackIcon copied={copied} className="size-3.5" />
      {label}
    </ContextMenuItem>
  )
}
