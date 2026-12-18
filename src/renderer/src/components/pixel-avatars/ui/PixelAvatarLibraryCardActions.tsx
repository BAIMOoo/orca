import { Download, Pencil, Trash2 } from 'lucide-react'
import { HoldConfirmButton } from '@/components/fork-motion'
import { Button } from '@/components/ui/button'
import type { CustomPixelAvatarItem, PixelAvatarStudioLabels } from './pixel-avatar-studio-contract'

export type PixelAvatarLibraryCardActionsProps = {
  readonly item: CustomPixelAvatarItem
  readonly isBotReadOnlyOrOffline: boolean
  readonly isLocked: boolean
  readonly labels: PixelAvatarStudioLabels
  readonly onApply: () => void
  readonly onEdit: () => void
  readonly onRename: () => void
  readonly onExportPng: () => void
  readonly onDelete: () => void
}

export function PixelAvatarLibraryCardActions({
  isBotReadOnlyOrOffline,
  isLocked,
  labels,
  onApply,
  onEdit,
  onRename,
  onExportPng,
  onDelete
}: PixelAvatarLibraryCardActionsProps): React.JSX.Element {
  return (
    <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-border pt-2.5">
      <Button
        type="button"
        variant="default"
        size="xs"
        disabled={isBotReadOnlyOrOffline || isLocked}
        onClick={onApply}
      >
        {labels.libraryActionApply}
      </Button>
      <Button type="button" variant="outline" size="xs" disabled={isLocked} onClick={onEdit}>
        {labels.libraryActionEdit}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        disabled={isLocked}
        aria-label={labels.libraryActionRename}
        onClick={onRename}
      >
        <Pencil className="size-3" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        disabled={isLocked}
        aria-label={labels.libraryActionExportPng}
        onClick={onExportPng}
      >
        <Download className="size-3" />
      </Button>
      <HoldConfirmButton
        variant="ghost-muted-destructive"
        size="icon-xs"
        disabled={isLocked}
        aria-label={labels.libraryActionDelete}
        className="ml-auto"
        onConfirm={onDelete}
      >
        <Trash2 className="size-3" />
      </HoldConfirmButton>
    </div>
  )
}
