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
  return (
    <ForkCollapse open={open}>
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
              {hasWriteError ? labels.failedDraftDiscardHeading : labels.unsavedDraftHeading}
            </p>
            <div id={bodyId} className="space-y-0.5 text-2xs text-foreground">
              <p>{hasWriteError ? labels.failedDraftDiscardBody : labels.unsavedDraftBody}</p>
              {pendingActionSummary ? (
                <p data-testid="pixel-discard-action-target" className="font-medium">
                  {pendingActionSummary}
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
    </ForkCollapse>
  )
}
