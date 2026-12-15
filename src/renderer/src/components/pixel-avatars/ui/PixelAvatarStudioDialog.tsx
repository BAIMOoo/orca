import { useCallback, useEffect, useId, useRef } from 'react'
import {
  AlertCircle,
  Check,
  FolderHeart,
  Grid2x2,
  Loader2,
  Paintbrush,
  RotateCcw
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { TooltipProvider } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import type {
  PixelAvatarStudioDialogProps,
  PixelAvatarStudioTab
} from './pixel-avatar-studio-contract'
import { formatPendingDiscardActionSummary } from './pixel-avatar-draft-guard'
import { PixelAvatarEditorTab } from './PixelAvatarEditorTab'
import { PixelAvatarGalleryTab } from './PixelAvatarGalleryTab'
import { PixelAvatarLibraryTab } from './PixelAvatarLibraryTab'
import { usePixelAvatarStudioController } from './use-pixel-avatar-studio-controller'

function isStudioTab(value: string): value is PixelAvatarStudioTab {
  return value === 'gallery' || value === 'editor' || value === 'library'
}

function PixelAvatarStudioDialogSession(props: PixelAvatarStudioDialogProps): React.JSX.Element {
  const { adapter, botName } = props
  const discardTitleId = useId()
  const discardBodyId = useId()
  const workspaceRef = useRef<HTMLDivElement | null>(null)
  const cancelDiscardButtonRef = useRef<HTMLButtonElement | null>(null)
  const closeColorPickerRef = useRef<(() => boolean) | null>(null)
  const handleRegisterColorPickerDismiss = useCallback((dismiss: (() => boolean) | null) => {
    closeColorPickerRef.current = dismiss
  }, [])
  const controller = usePixelAvatarStudioController(props)
  const {
    labels,
    isBusy,
    isResetting,
    isReadOnlyOrOffline,
    pendingDiscardAction,
    consumeDiscardReturnFocus
  } = controller
  const isDiscardConfirmOpen = pendingDiscardAction !== null
  const isWorkspaceLocked = isBusy || isDiscardConfirmOpen
  const pendingActionSummary = pendingDiscardAction
    ? formatPendingDiscardActionSummary(pendingDiscardAction, labels, controller.activeLocale)
    : null
  const resetDisabled =
    !adapter.canResetToDefault ||
    isReadOnlyOrOffline ||
    !adapter.onResetToDefault ||
    isWorkspaceLocked

  useEffect(() => {
    const dialogClose = workspaceRef.current?.parentElement?.querySelector<HTMLButtonElement>(
      ':scope > [data-slot="dialog-close"]'
    )
    if (dialogClose) {
      dialogClose.disabled = isDiscardConfirmOpen
    }
    if (isDiscardConfirmOpen) {
      cancelDiscardButtonRef.current?.focus()
      return
    }
    const target = consumeDiscardReturnFocus()
    if (target && target.isConnected) {
      target.focus()
    }
  }, [consumeDiscardReturnFocus, isDiscardConfirmOpen])

  return (
    <Dialog open onOpenChange={controller.handleDialogOpenChange}>
      <DialogContent
        showCloseButton
        busy={isBusy}
        onPointerDownOutside={(event) => {
          if (pendingDiscardAction) {
            event.preventDefault()
          }
        }}
        onInteractOutside={(event) => {
          if (pendingDiscardAction) {
            event.preventDefault()
          }
        }}
        onEscapeKeyDown={(event) => {
          if (pendingDiscardAction) {
            event.preventDefault()
            controller.handleCancelDiscard()
            return
          }
          if (closeColorPickerRef.current?.()) {
            event.preventDefault()
          }
        }}
        className="flex max-h-[calc(100dvh-2.5rem)] w-full flex-col overflow-hidden sm:max-w-[940px]"
      >
        <TooltipProvider>
          <DialogHeader>
            <div className="flex flex-wrap items-center gap-2">
              <DialogTitle>{labels.studioHeading}</DialogTitle>
              {botName ? <Badge variant="secondary">{botName}</Badge> : null}
            </div>
            <DialogDescription>{labels.studioSummary}</DialogDescription>
          </DialogHeader>

          {pendingDiscardAction ? (
            <div
              role="alertdialog"
              aria-labelledby={discardTitleId}
              aria-describedby={discardBodyId}
              data-testid="pixel-unsaved-draft-confirm"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/45 bg-destructive/10 px-3 py-2.5 text-xs text-foreground"
            >
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
                <div className="min-w-0 space-y-0.5">
                  <p id={discardTitleId} className="font-semibold text-foreground">
                    {controller.editorWriteError
                      ? labels.failedDraftDiscardHeading
                      : labels.unsavedDraftHeading}
                  </p>
                  <div id={discardBodyId} className="space-y-0.5 text-2xs text-foreground">
                    <p>
                      {controller.editorWriteError
                        ? labels.failedDraftDiscardBody
                        : labels.unsavedDraftBody}
                    </p>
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
                  ref={cancelDiscardButtonRef}
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-testid="pixel-discard-cancel"
                  onClick={controller.handleCancelDiscard}
                >
                  {labels.actionKeepDraft}
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  data-testid="pixel-discard-confirm"
                  onClick={controller.handleConfirmDiscard}
                >
                  {labels.actionDiscardDraft}
                </Button>
              </div>
            </div>
          ) : null}

          <Tabs
            ref={workspaceRef}
            value={controller.activeTab}
            inert={isDiscardConfirmOpen || undefined}
            aria-hidden={isDiscardConfirmOpen || undefined}
            onValueChange={(nextValue) => {
              if (!isWorkspaceLocked && isStudioTab(nextValue)) {
                controller.setActiveTab(nextValue)
              }
            }}
            className={cn(
              'flex min-h-0 flex-1 flex-col overflow-hidden',
              isDiscardConfirmOpen && 'pointer-events-none select-none'
            )}
          >
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <TabsList
                data-testid="studio-tabs-list"
                className="max-w-full flex-wrap justify-start group-data-[orientation=horizontal]/tabs:h-auto"
              >
                <TabsTrigger
                  value="gallery"
                  disabled={isWorkspaceLocked}
                  data-testid="studio-tab-gallery"
                  className="h-8 flex-none"
                >
                  <Grid2x2 className="size-3.5" />
                  {labels.tabGallery}
                </TabsTrigger>
                <TabsTrigger
                  value="editor"
                  disabled={isWorkspaceLocked}
                  data-testid="studio-tab-editor"
                  className="h-8 flex-none"
                >
                  <Paintbrush className="size-3.5" />
                  {labels.tabEditor}
                </TabsTrigger>
                <TabsTrigger
                  value="library"
                  disabled={isWorkspaceLocked}
                  data-testid="studio-tab-library"
                  className="h-8 flex-none"
                >
                  <FolderHeart className="size-3.5" />
                  {labels.tabLibrary}
                  <Badge variant="compactMuted">{adapter.customLibrary.length}</Badge>
                </TabsTrigger>
              </TabsList>

              {controller.currentCustomAvatar && controller.activeTab !== 'editor' ? (
                <Button
                  type="button"
                  variant="outline"
                  size="toolbar"
                  disabled={isWorkspaceLocked}
                  onClick={() => {
                    if (controller.currentCustomAvatar) {
                      controller.handleEditCustomItem(controller.currentCustomAvatar)
                    }
                  }}
                >
                  <Paintbrush className="size-3.5" />
                  {labels.actionEditCurrentCustom}
                </Button>
              ) : null}
            </div>

            <TabsContent
              value="gallery"
              className="mt-3 flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              <PixelAvatarGalleryTab
                animePresets={adapter.animePresets}
                classicPresets={adapter.classicPresets}
                currentBotAvatarSource={adapter.currentBotAvatarSource}
                isBotReadOnlyOrOffline={isReadOnlyOrOffline}
                isBusy={isBusy}
                isInteractionLocked={isDiscardConfirmOpen}
                locale={controller.activeLocale}
                labels={labels}
                errorMessage={controller.galleryError}
                onApplyPreset={controller.handleApplyPreset}
                onRemixPreset={controller.handleRemixPreset}
              />
            </TabsContent>

            <TabsContent
              value="editor"
              className="mt-3 flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              <PixelAvatarEditorTab
                state={controller.editorState}
                dispatch={controller.dispatchEditor}
                allPresets={controller.allPresets}
                isBotReadOnlyOrOffline={isReadOnlyOrOffline}
                isBusy={isBusy}
                isInteractionLocked={isDiscardConfirmOpen}
                locale={controller.activeLocale}
                labels={labels}
                writeError={controller.editorWriteError}
                applyError={controller.editorApplyError}
                statusMessage={controller.editorStatus}
                onResizePixels={adapter.onResizePixels}
                onConvertImageToPixels={adapter.onConvertImageToPixels}
                onRequestResetBlank={controller.handleResetBlankInEditor}
                onRequestRemixPreset={controller.handleRemixPreset}
                onRegisterColorPickerDismiss={handleRegisterColorPickerDismiss}
                onSaveCreateOnly={() => void controller.runSaveCustom('create')}
                onSaveAndApply={controller.handleSaveAndApply}
                onSaveOverwrite={() => void controller.runSaveCustom('overwrite')}
                onSaveAsNew={() => void controller.runSaveCustom('create')}
                onApplyCustom={controller.handleApplyCurrentCustom}
                onExportPng={() =>
                  adapter.onExportSinglePng({
                    name: controller.resolveArtworkName(),
                    gridSize: controller.editorState.gridSize,
                    pixels: controller.editorState.pixels
                  })
                }
                onExportFailedDraftJson={controller.handleExportFailedDraftJson}
              />
            </TabsContent>

            <TabsContent
              value="library"
              className="mt-3 flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              <PixelAvatarLibraryTab
                items={adapter.customLibrary}
                currentBotAvatarSource={adapter.currentBotAvatarSource}
                isBotReadOnlyOrOffline={isReadOnlyOrOffline}
                isBusy={isBusy}
                isInteractionLocked={isDiscardConfirmOpen}
                hasFailedDraft={controller.editorWriteError !== null}
                locale={controller.activeLocale}
                labels={labels}
                applyError={controller.libraryApplyError}
                onApplyCustomItem={controller.handleApplyLibraryItem}
                onEditCustomItem={controller.handleEditCustomItem}
                onCreateBlank={controller.handleCreateBlank}
                onRenameCustomItem={adapter.onRenameCustomAvatar}
                onDeleteCustomItem={adapter.onDeleteCustomAvatar}
                onExportSinglePng={adapter.onExportSinglePng}
                onExportLibraryJson={controller.handleExportLibraryJson}
                onImportLibraryJson={adapter.onImportLibraryJson}
              />
            </TabsContent>
          </Tabs>

          <div
            inert={isDiscardConfirmOpen || undefined}
            aria-hidden={isDiscardConfirmOpen || undefined}
            className={cn(
              'border-t border-border pt-3',
              isDiscardConfirmOpen && 'pointer-events-none opacity-60 select-none'
            )}
          >
            <DialogFooter className="sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="studio-reset-default-button"
                  disabled={resetDisabled}
                  onClick={() => void controller.handleResetToDefault()}
                >
                  {isResetting ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="size-3.5" />
                  )}
                  {isResetting ? labels.actionResetting : labels.actionResetDefault}
                </Button>

                {controller.resetError ? (
                  <span
                    role="alert"
                    className="inline-flex items-center gap-1.5 rounded-md border border-destructive/45 bg-destructive/10 px-2 py-1 text-xs text-foreground"
                  >
                    <AlertCircle className="size-3.5 shrink-0 text-destructive" />
                    {controller.resetError}
                  </span>
                ) : null}

                {controller.resetStatus && !controller.resetError ? (
                  <span
                    role="status"
                    className="inline-flex items-center gap-1.5 text-xs text-status-success"
                  >
                    <Check className="size-3.5 shrink-0" />
                    {controller.resetStatus}
                  </span>
                ) : null}
              </div>

              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid="studio-footer-close-button"
                disabled={isWorkspaceLocked}
                onClick={() => controller.handleDialogOpenChange(false)}
              >
                {labels.actionClose}
              </Button>
            </DialogFooter>
          </div>
        </TooltipProvider>
      </DialogContent>
    </Dialog>
  )
}

export function PixelAvatarStudioDialog(props: PixelAvatarStudioDialogProps): React.JSX.Element {
  if (!props.open) {
    return <Dialog open={false} onOpenChange={props.onOpenChange} />
  }
  return <PixelAvatarStudioDialogSession {...props} />
}
