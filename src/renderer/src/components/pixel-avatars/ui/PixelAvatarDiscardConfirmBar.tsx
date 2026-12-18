import { useState } from 'react'
import type React from 'react'
import { AlertCircle } from 'lucide-react'
import { ForkCollapse } from '@/components/fork-motion'
import { Button } from '@/components/ui/button'
import type { PixelAvatarStudioLabels } from './pixel-avatar-studio-contract'

export type PixelAvatarDiscardConfirmBarProps = {
  readonly open: boolean
  readonly hasWriteError: boolean
  readonly pendingActionSummary: string | null
  readonly titleId: string
  readonly bodyId: string
  readonly cancelButtonRef: React.RefObject<HTMLButtonElement | null>
  readonly labels: PixelAvatarStudioLabels
  readonly onCancel: () => void
  readonly onConfirm: () => void
}

type FrozenDiscardSnapshot = {
  readonly hasWriteError: boolean
  readonly pendingActionSummary: string | null
}

export function PixelAvatarDiscardConfirmBar({
  open,
  hasWriteError,
  pendingActionSummary,
  titleId,
  bodyId,
  cancelButtonRef,
  labels,
  onCancel,
  onConfirm
}: PixelAvatarDiscardConfirmBarProps): React.JSX.Element {
  const [frozen, setFrozen] = useState<FrozenDiscardSnapshot>(() => ({
    hasWriteError,
    pendingActionSummary
  }))
  if (
    open &&
    (frozen.hasWriteError !== hasWriteError || frozen.pendingActionSummary !== pendingActionSummary)
  ) {
    setFrozen({ hasWriteError, pendingActionSummary })
  }
  const displayWriteError = open ? hasWriteError : frozen.hasWriteError
  const displaySummary = open ? pendingActionSummary : frozen.pendingActionSummary

  return (
    <ForkCollapse open={open}>
      <div className="pt-3">
        <div
          role={open ? 'alertdialog' : undefined}
          aria-labelledby={open ? titleId : undefined}
          aria-describedby={open ? bodyId : undefined}
          data-testid={open ? 'pixel-unsaved-draft-confirm' : undefined}
          className="orca-fm-fade-up flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/45 bg-destructive/10 px-3 py-2.5 text-xs text-foreground"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
            <div className="min-w-0 space-y-0.5">
              <p id={titleId} className="font-semibold text-foreground">
                {displayWriteError ? labels.failedDraftDiscardHeading : labels.unsavedDraftHeading}
              </p>
              <div id={bodyId} className="space-y-0.5 text-2xs text-foreground">
                <p>{displayWriteError ? labels.failedDraftDiscardBody : labels.unsavedDraftBody}</p>
                {displaySummary ? (
                  <p
                    data-testid={open ? 'pixel-discard-action-target' : undefined}
                    className="font-medium"
                  >
                    {displaySummary}
                  </p>
                ) : null}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              ref={open ? cancelButtonRef : undefined}
              type="button"
              variant="ghost"
              size="sm"
              data-testid={open ? 'pixel-discard-cancel' : undefined}
              onClick={onCancel}
            >
              {labels.actionKeepDraft}
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              data-testid={open ? 'pixel-discard-confirm' : undefined}
              onClick={onConfirm}
            >
              {labels.actionDiscardDraft}
            </Button>
          </div>
        </div>
      </div>
    </ForkCollapse>
  )
}
