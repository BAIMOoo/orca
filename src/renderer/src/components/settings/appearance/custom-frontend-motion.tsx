import { useState } from 'react'
import { AlertCircle, AlertTriangle, CheckCircle2, Package, ShieldAlert } from 'lucide-react'
import type { CustomFrontendMode } from '../../../../../preload/api/app-api'
import {
  FORK_SPRING_GENTLE,
  ForkCollapse,
  ForkMotionElement,
  ForkMotionProvider
} from '@/components/fork-motion'
import { Badge } from '@/components/ui/badge'
import {
  readPrefersReducedMotion,
  usePrefersReducedMotion
} from '@/hooks/theme/usePrefersReducedMotion'
import './custom-frontend-setting.css'

export type CustomFrontendBadgeVariant = 'compactMuted' | 'success' | 'warning'

const MotionSpan = ForkMotionElement.span

function ModeBadgeIcon({ mode }: { readonly mode: CustomFrontendMode }) {
  switch (mode) {
    case 'custom':
      return <CheckCircle2 aria-hidden="true" className="size-3" />
    case 'unavailable':
      return <AlertTriangle aria-hidden="true" className="size-3" />
    case 'disabled-by-policy':
    case 'disabled-by-safe-mode':
      return <ShieldAlert aria-hidden="true" className="size-3" />
    case 'bundled':
      return <Package aria-hidden="true" className="size-3" />
  }
}

export function CustomFrontendModeBadge({
  mode,
  variant,
  label
}: {
  readonly mode: CustomFrontendMode
  readonly variant: CustomFrontendBadgeVariant
  readonly label: string
}) {
  const prefersReducedMotion = usePrefersReducedMotion()
  const reduced = prefersReducedMotion || readPrefersReducedMotion()
  const layoutTransition = reduced ? { duration: 0 } : { layout: FORK_SPRING_GENTLE }
  const iconTransition = reduced ? { duration: 0 } : FORK_SPRING_GENTLE

  return (
    <ForkMotionProvider>
      <Badge variant={variant} asChild>
        <MotionSpan
          layout={!reduced}
          data-testid="custom-frontend-mode-badge"
          data-mode={mode}
          transition={layoutTransition}
          className="orca-cf-mode-badge"
        >
          <MotionSpan
            key={mode}
            initial={reduced ? false : { opacity: 0, scale: 0.75 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={iconTransition}
            className="orca-cf-mode-badge-icon inline-flex shrink-0 items-center"
          >
            <ModeBadgeIcon mode={mode} />
          </MotionSpan>
          <MotionSpan layout={reduced ? false : 'position'} transition={layoutTransition}>
            {label}
          </MotionSpan>
        </MotionSpan>
      </Badge>
    </ForkMotionProvider>
  )
}

export function CustomFrontendDirectoryCard({
  directory,
  label
}: {
  readonly directory: string | null
  readonly label: string
}) {
  const open = Boolean(directory)
  const [frozenDirectory, setFrozenDirectory] = useState<string | null>(directory)
  if (open && directory !== frozenDirectory) {
    setFrozenDirectory(directory)
  }
  const displayDirectory = open ? directory : frozenDirectory

  return (
    <ForkCollapse open={open}>
      <div className="pt-3">
        <div
          data-testid={
            open ? 'custom-frontend-directory-card' : 'custom-frontend-directory-exiting'
          }
          className="orca-fm-fade-up space-y-1 rounded-md border border-border bg-muted/40 px-3 py-2"
        >
          <p className="text-2xs font-medium text-muted-foreground">{label}</p>
          <code className="block break-all font-mono text-xs text-foreground select-text">
            {displayDirectory}
          </code>
        </div>
      </div>
    </ForkCollapse>
  )
}

export function CustomFrontendNoticeBanner({
  open,
  tone,
  message
}: {
  readonly open: boolean
  readonly tone: 'warning' | 'muted' | 'error'
  readonly message: string | null
}) {
  const [frozenMessage, setFrozenMessage] = useState<string | null>(message)
  if (open && message !== null && message !== frozenMessage) {
    setFrozenMessage(message)
  }
  const displayMessage = open ? message : frozenMessage
  const isError = tone === 'error'
  const Icon = isError ? AlertCircle : AlertTriangle

  return (
    <ForkCollapse open={open}>
      <div className="pt-3">
        {tone === 'muted' ? (
          <div className="orca-fm-fade-up min-w-0 max-w-full rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground break-words [overflow-wrap:anywhere]">
            {displayMessage}
          </div>
        ) : (
          <div
            role={isError && open ? 'alert' : undefined}
            className={
              isError
                ? 'orca-fm-fade-up flex min-w-0 max-w-full items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-[color-mix(in_srgb,var(--destructive)_75%,var(--foreground))]'
                : 'orca-fm-fade-up flex min-w-0 max-w-full items-start gap-2 rounded-md border border-status-warning-border bg-status-warning-background px-3 py-2 text-xs text-status-warning-text'
            }
          >
            <Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <p className="min-w-0 flex-1 select-text break-words [overflow-wrap:anywhere]">
              {displayMessage}
            </p>
          </div>
        )}
      </div>
    </ForkCollapse>
  )
}
