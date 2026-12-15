import { useRef, useState } from 'react'
import {
  AlertCircle,
  Check,
  Download,
  FilePlus2,
  FolderOpen,
  Loader2,
  Pencil,
  ShieldAlert,
  Trash2,
  Upload,
  X
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type {
  BotPixelAvatarSource,
  CustomPixelAvatarItem,
  PixelAvatarStudioAdapter,
  PixelAvatarStudioLabels
} from './pixel-avatar-studio-contract'
import {
  formatGridBadge,
  formatImportResultSummary,
  formatLibraryTimestamp
} from './pixel-avatar-studio-labels'
import { PixelAvatarPreviewCanvas } from './PixelAvatarPreviewCanvas'

async function runImportLibraryJson(
  onImportLibraryJson: PixelAvatarStudioAdapter['onImportLibraryJson'],
  file: File,
  labels: PixelAvatarStudioLabels
): Promise<
  | { readonly ok: true; readonly summary: string }
  | { readonly ok: false; readonly errorMessage: string }
> {
  try {
    const result = await onImportLibraryJson(file)
    if (!result.ok) {
      return { ok: false, errorMessage: result.message || labels.libraryImportFailedFallback }
    }
    return {
      ok: true,
      summary: formatImportResultSummary(labels, result.value.imported, result.value.skipped)
    }
  } catch {
    return { ok: false, errorMessage: labels.libraryImportFailedFallback }
  }
}

export type PixelAvatarLibraryTabProps = {
  readonly items: readonly CustomPixelAvatarItem[]
  readonly currentBotAvatarSource?: BotPixelAvatarSource | null
  readonly isBotReadOnlyOrOffline: boolean
  readonly isBusy: boolean
  readonly isInteractionLocked?: boolean
  readonly hasFailedDraft?: boolean
  readonly locale: string | undefined
  readonly labels: PixelAvatarStudioLabels
  readonly applyError: string | null
  readonly onApplyCustomItem: (item: CustomPixelAvatarItem) => Promise<void>
  readonly onEditCustomItem: (item: CustomPixelAvatarItem) => void
  readonly onCreateBlank: () => void
  readonly onRenameCustomItem: PixelAvatarStudioAdapter['onRenameCustomAvatar']
  readonly onDeleteCustomItem: PixelAvatarStudioAdapter['onDeleteCustomAvatar']
  readonly onExportSinglePng: PixelAvatarStudioAdapter['onExportSinglePng']
  readonly onExportLibraryJson: PixelAvatarStudioAdapter['onExportLibraryJson']
  readonly onImportLibraryJson: PixelAvatarStudioAdapter['onImportLibraryJson']
}

export function PixelAvatarLibraryTab({
  items,
  currentBotAvatarSource,
  isBotReadOnlyOrOffline,
  isBusy,
  isInteractionLocked = false,
  hasFailedDraft = false,
  locale,
  labels,
  applyError,
  onApplyCustomItem,
  onEditCustomItem,
  onCreateBlank,
  onRenameCustomItem,
  onDeleteCustomItem,
  onExportSinglePng,
  onExportLibraryJson,
  onImportLibraryJson
}: PixelAvatarLibraryTabProps): React.JSX.Element {
  const importInputRef = useRef<HTMLInputElement | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [feedbackError, setFeedbackError] = useState<string | null>(null)
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null)
  const [isImporting, setIsImporting] = useState(false)

  const isLocked = isBusy || isInteractionLocked
  const activeCustomId =
    currentBotAvatarSource?.kind === 'custom' ? currentBotAvatarSource.sourceId : null

  const startRename = (item: CustomPixelAvatarItem): void => {
    setRenamingId(item.id)
    setRenameDraft(item.name)
    setFeedbackError(null)
  }

  const commitRename = (id: string): void => {
    const trimmed = renameDraft.trim()
    if (!trimmed) {
      return
    }
    const result = onRenameCustomItem(id, trimmed)
    if (!result.ok) {
      setFeedbackError(result.message)
      return
    }
    setFeedbackError(null)
    setRenamingId(null)
  }

  const handleDelete = (id: string): void => {
    const result = onDeleteCustomItem(id)
    if (!result.ok) {
      setFeedbackError(result.message)
      return
    }
    setFeedbackError(null)
    if (renamingId === id) {
      setRenamingId(null)
    }
  }

  const handleImportFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>
  ): Promise<void> => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) {
      return
    }
    setFeedbackError(null)
    setFeedbackSuccess(null)
    setIsImporting(true)
    const outcome = await runImportLibraryJson(onImportLibraryJson, file, labels)
    setIsImporting(false)
    if (!outcome.ok) {
      setFeedbackError(outcome.errorMessage)
      return
    }
    setFeedbackSuccess(outcome.summary)
  }

  const combinedError = feedbackError ?? applyError

  return (
    <div
      data-slot="pixel-avatar-library-tab"
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/25 px-3 py-2">
        <div className="flex items-center gap-2">
          <h3 className="text-xs font-semibold text-foreground">{labels.libraryHeading}</h3>
          <Badge variant="compactMuted">{items.length}</Badge>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={importInputRef}
            data-testid="pixel-library-import-input"
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={handleImportFileChange}
          />
          <Button
            type="button"
            variant="outline"
            size="toolbar"
            disabled={isLocked}
            onClick={onCreateBlank}
          >
            <FilePlus2 className="size-3.5" />
            {labels.libraryNewBlank}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="toolbar"
            disabled={isImporting || isLocked}
            onClick={() => importInputRef.current?.click()}
          >
            {isImporting ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Upload className="size-3.5" />
            )}
            {labels.libraryImportJson}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="toolbar"
            disabled={isLocked || (items.length === 0 && !hasFailedDraft)}
            onClick={() => void onExportLibraryJson()}
          >
            <Download className="size-3.5" />
            {labels.libraryExportJson}
          </Button>
        </div>
      </div>

      {isBotReadOnlyOrOffline ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-status-warning-border bg-status-warning-background px-3 py-2 text-xs text-status-warning-text"
        >
          <ShieldAlert className="mt-0.5 size-4 shrink-0" />
          <span>{labels.readOnlyOrOfflineNotice}</span>
        </div>
      ) : null}

      {combinedError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-destructive/45 bg-destructive/10 px-3 py-2 text-xs text-foreground"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
          <span>{combinedError}</span>
        </div>
      ) : null}

      {feedbackSuccess ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-status-success-border bg-status-success-background px-3 py-2 text-xs text-status-success"
        >
          <Check className="size-4 shrink-0" />
          <span>{feedbackSuccess}</span>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-sleek pr-1">
        {items.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-muted/20 px-6 py-12 text-center">
            <FolderOpen className="size-8 text-muted-foreground" />
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">{labels.libraryEmptyHeading}</p>
              <p className="max-w-md text-xs text-muted-foreground">{labels.libraryEmptyHint}</p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <Button
                type="button"
                variant="default"
                size="sm"
                disabled={isLocked}
                onClick={onCreateBlank}
              >
                <FilePlus2 className="size-4" />
                {labels.libraryNewBlank}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isImporting || isLocked}
                onClick={() => importInputRef.current?.click()}
              >
                <Upload className="size-4" />
                {labels.libraryImportJson}
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((item) => {
              const isCurrent = activeCustomId === item.id
              const isRenaming = renamingId === item.id
              return (
                <div
                  key={item.id}
                  data-testid={`library-card-${item.id}`}
                  className="flex flex-col gap-3 rounded-xl border border-border bg-card p-3"
                >
                  <div className="flex items-start gap-3">
                    <div className="relative shrink-0">
                      <PixelAvatarPreviewCanvas pixels={item.pixels} size={64} />
                      <span className="absolute -right-1.5 -bottom-1 rounded-md bg-background p-0.5 shadow-xs ring-1 ring-border">
                        <PixelAvatarPreviewCanvas pixels={item.pixels} size={20} />
                      </span>
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      {isRenaming ? (
                        <div className="flex items-center gap-1">
                          <Input
                            density="compact"
                            maxLength={48}
                            disabled={isLocked}
                            aria-label={labels.libraryRenameAria}
                            value={renameDraft}
                            onChange={(event) => setRenameDraft(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') {
                                event.preventDefault()
                                commitRename(item.id)
                              } else if (event.key === 'Escape') {
                                event.preventDefault()
                                setRenamingId(null)
                              }
                            }}
                          />
                          <Button
                            type="button"
                            variant="default"
                            size="icon-xs"
                            aria-label={labels.libraryActionSaveName}
                            onClick={() => commitRename(item.id)}
                          >
                            <Check className="size-3" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            aria-label={labels.libraryActionCancelRename}
                            onClick={() => setRenamingId(null)}
                          >
                            <X className="size-3" />
                          </Button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm font-medium text-foreground">
                            {item.name}
                          </span>
                          {isCurrent ? (
                            <Badge variant="success">{labels.activeOnBotTag}</Badge>
                          ) : null}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant="compactOutline">{formatGridBadge(item.gridSize)}</Badge>
                        <span className="text-2xs text-muted-foreground">
                          {formatLibraryTimestamp(item.updatedAt, locale)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-border pt-2.5">
                    <Button
                      type="button"
                      variant="default"
                      size="xs"
                      disabled={isBotReadOnlyOrOffline || isLocked}
                      onClick={() => void onApplyCustomItem(item)}
                    >
                      {labels.libraryActionApply}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={isLocked}
                      onClick={() => onEditCustomItem(item)}
                    >
                      {labels.libraryActionEdit}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={isLocked}
                      aria-label={labels.libraryActionRename}
                      onClick={() => startRename(item)}
                    >
                      <Pencil className="size-3" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      disabled={isLocked}
                      aria-label={labels.libraryActionExportPng}
                      onClick={() =>
                        void onExportSinglePng({
                          name: item.name,
                          gridSize: item.gridSize,
                          pixels: item.pixels
                        })
                      }
                    >
                      <Download className="size-3" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost-muted-destructive"
                      size="icon-xs"
                      disabled={isLocked}
                      aria-label={labels.libraryActionDelete}
                      className="ml-auto"
                      onClick={() => handleDelete(item.id)}
                    >
                      <Trash2 className="size-3" />
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
