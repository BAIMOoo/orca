import { useId } from 'react'
import { AlertCircle, Check, CopyPlus, Download, Loader2, Save, ShieldAlert } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type {
  PixelAvatarStudioLabels,
  PixelLibraryWriteError,
  PixelMatrix
} from './pixel-avatar-studio-contract'
import type { EditorOrigin } from './pixel-avatar-editor-history'
import { PixelAvatarMultiSizePreview } from './PixelAvatarPreviewCanvas'

export type PixelAvatarEditorInspectorProps = {
  readonly pixels: PixelMatrix
  readonly artworkName: string
  readonly origin: EditorOrigin
  readonly isDirty: boolean
  readonly isBotReadOnlyOrOffline: boolean
  readonly isBusy: boolean
  readonly isInteractionLocked?: boolean
  readonly labels: PixelAvatarStudioLabels
  readonly writeError: { readonly error: PixelLibraryWriteError; readonly message: string } | null
  readonly applyError: string | null
  readonly statusMessage: string | null
  readonly onChangeName: (name: string) => void
  readonly onSaveCreateOnly: () => void
  readonly onSaveAndApply: () => Promise<void>
  readonly onSaveOverwrite: () => void
  readonly onSaveAsNew: () => void
  readonly onApplyCustom: () => Promise<void>
  readonly onExportPng: () => Promise<void> | void
  readonly onExportFailedDraftJson: () => Promise<void> | void
}

export function PixelAvatarEditorInspector({
  pixels,
  artworkName,
  origin,
  isDirty,
  isBotReadOnlyOrOffline,
  isBusy,
  isInteractionLocked = false,
  labels,
  writeError,
  applyError,
  statusMessage,
  onChangeName,
  onSaveCreateOnly,
  onSaveAndApply,
  onSaveOverwrite,
  onSaveAsNew,
  onApplyCustom,
  onExportPng,
  onExportFailedDraftJson
}: PixelAvatarEditorInspectorProps): React.JSX.Element {
  const artworkNameInputId = useId()
  const originTag =
    origin.kind === 'custom'
      ? labels.editorOriginCustomTag
      : origin.kind === 'remix'
        ? labels.editorOriginRemixTag
        : labels.editorOriginBlankTag

  const isLocked = isBusy || isInteractionLocked
  const customPrimaryLabel = isBusy
    ? labels.actionApplying
    : isDirty
      ? labels.actionSaveAndApply
      : labels.actionApplyToBot

  return (
    <aside className="flex flex-col gap-3 rounded-xl border border-border bg-muted/20 p-3.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant={origin.kind === 'custom' ? 'secondary' : 'outline'}>{originTag}</Badge>
      </div>

      {origin.kind === 'remix' ? (
        <p className="text-2xs leading-relaxed text-muted-foreground">
          {labels.editorRemixCreatesNewNote}
        </p>
      ) : null}

      <PixelAvatarMultiSizePreview pixels={pixels} labels={labels} />

      <div className="space-y-1.5">
        <Label htmlFor={artworkNameInputId}>{labels.editorArtworkNameField}</Label>
        <Input
          id={artworkNameInputId}
          density="compact"
          maxLength={48}
          disabled={isLocked}
          value={artworkName}
          placeholder={labels.editorArtworkNameHint}
          onChange={(event) => onChangeName(event.target.value)}
        />
      </div>

      {writeError ? (
        <div
          role="alert"
          data-testid="pixel-write-failure-banner"
          className="orca-fm-fade-up flex flex-col gap-2 rounded-lg border border-destructive/45 bg-destructive/10 p-3 text-xs text-foreground"
        >
          <div className="flex items-start gap-2 font-semibold">
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
            <span>{labels.writeFailureHeading}</span>
          </div>
          <p className="text-2xs text-foreground">{writeError.message}</p>
          <p className="text-2xs text-foreground">{labels.writeFailureBackupHint}</p>
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={isLocked}
              onClick={() => void onExportPng()}
            >
              <Download className="size-3" />
              {labels.actionExportPng}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="xs"
              data-testid="pixel-write-failure-export-json"
              disabled={isLocked}
              onClick={() => void onExportFailedDraftJson()}
            >
              <Download className="size-3" />
              {labels.writeFailureExportJson}
            </Button>
          </div>
        </div>
      ) : null}

      {applyError ? (
        <div
          role="alert"
          className="orca-fm-fade-up flex items-start gap-2 rounded-lg border border-destructive/45 bg-destructive/10 px-2.5 py-2 text-2xs text-foreground"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
          <span>{applyError}</span>
        </div>
      ) : null}

      {statusMessage && !writeError && !applyError ? (
        <div
          role="status"
          className="orca-fm-fade-up flex items-center gap-2 rounded-lg border border-status-success-border bg-status-success-background px-2.5 py-2 text-2xs text-status-success"
        >
          <Check className="size-3.5 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      ) : null}

      {isBotReadOnlyOrOffline ? (
        <div
          role="status"
          className="orca-fm-fade-up flex items-start gap-2 rounded-lg border border-status-warning-border bg-status-warning-background px-2.5 py-2 text-2xs text-status-warning-text"
        >
          <ShieldAlert className="mt-0.5 size-3.5 shrink-0" />
          <span>{labels.readOnlyOrOfflineNotice}</span>
        </div>
      ) : null}

      <div className="mt-auto flex flex-col gap-2 pt-1">
        {origin.kind === 'custom' ? (
          <>
            <Button
              type="button"
              variant="default"
              size="sm"
              data-testid="editor-primary-apply-button"
              disabled={isBotReadOnlyOrOffline || isLocked}
              onClick={() => void onApplyCustom()}
              className="w-full"
            >
              {isBusy ? (
                <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
              ) : (
                <Check className="size-4" />
              )}
              {customPrimaryLabel}
            </Button>
            <div data-testid="editor-custom-save-actions" className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={isLocked}
                onClick={onSaveOverwrite}
                className="h-auto min-h-8 max-w-full grow text-center whitespace-normal"
              >
                <Save className="size-3.5" />
                {labels.actionSaveOverwrite}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isLocked}
                onClick={onSaveAsNew}
                className="h-auto min-h-8 max-w-full grow text-center whitespace-normal"
              >
                <CopyPlus className="size-3.5" />
                {labels.actionSaveAsNew}
              </Button>
            </div>
          </>
        ) : (
          <>
            <Button
              type="button"
              variant="default"
              size="sm"
              data-testid="editor-primary-apply-button"
              disabled={isBotReadOnlyOrOffline || isLocked}
              onClick={() => void onSaveAndApply()}
              className="w-full"
            >
              {isBusy ? (
                <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
              ) : (
                <Check className="size-4" />
              )}
              {isBusy ? labels.actionApplying : labels.actionSaveAndApply}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={isLocked}
              onClick={onSaveCreateOnly}
              className="w-full"
            >
              <Save className="size-4" />
              {labels.actionSaveToLibrary}
            </Button>
          </>
        )}

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isLocked}
          onClick={() => void onExportPng()}
          className="w-full"
        >
          <Download className="size-4" />
          {labels.actionExportPng}
        </Button>
      </div>
    </aside>
  )
}
