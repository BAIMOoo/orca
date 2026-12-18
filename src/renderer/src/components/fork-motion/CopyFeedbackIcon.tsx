import { Check, Copy } from 'lucide-react'
import { cn } from '@/lib/class-names'
import './fork-motion.css'

export type CopyFeedbackIconProps = {
  copied: boolean
  className?: string
}

export function CopyFeedbackIcon({ copied, className }: CopyFeedbackIconProps) {
  return (
    <span
      aria-hidden="true"
      data-fm-copied={copied}
      className={cn('orca-fm-copy-icon size-4', className)}
    >
      <Copy className="orca-fm-copy-icon-idle size-full" />
      <Check className="orca-fm-copy-icon-done size-full" />
    </span>
  )
}
