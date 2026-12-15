import { useId } from 'react'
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
import type {
  PixelAvatarStudioDialogProps,
  PixelAvatarStudioTab
} from './pixel-avatar-studio-contract'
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
  const controller = usePixelAvatarStudioController(props)
  const { labels, isBusy, isResetting, isReadOnlyOrOffline, pendingDiscardAction } = controller
  const resetDisabled =
    !adapter.canResetToDefault || isReadOnlyOrOffline || !adapter.onResetToDefault || isBusy

  return (
    <Dialog open onOpenChange={controller.handleDialogOpenChange}>
      <DialogContent
        showCloseButton
        busy={isBusy}
        onEscapeKeyDown={(event) => {
          if (pendingDiscardAction) {
            event.preventDefault()
            controller.handleCancelDiscard()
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
                  <p id={discardBodyId} className="text-2xs text-foreground">
                    {controller.editorWriteError
                      ? labels.failedDraftDiscardBody
                      : labels.unsavedDraftBody}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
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
            value={controller.activeTab}
            onValueChange={(nextValue) => {
              if (!isBusy && isStudioTab(nextValue)) {
                controller.setActiveTab(nextValue)
              }
            }}
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <TabsList
                data-testid="studio-tabs-list"
                className="max-w-full flex-wrap justify-start group-data-[orientation=horizontal]/tabs:h-auto"
              >
                <TabsTrigger
                  value="gallery"
                  disabled={isBusy}
                  data-testid="studio-tab-gallery"
                  className="h-8 flex-none"
                >
                  <Grid2x2 className="size-3.5" />
                  {labels.tabGallery}
                </TabsTrigger>
                <TabsTrigger
                  value="editor"
                  disabled={isBusy}
                  data-testid="studio-tab-editor"
                  className="h-8 flex-none"
                >
                  <Paintbrush className="size-3.5" />
                  {labels.tabEditor}
                </TabsTrigger>
                <TabsTrigger
                  value="library"
                  disabled={isBusy}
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
                  disabled={isBusy}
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
                locale={controller.activeLocale}
                labels={labels}
                writeError={controller.editorWriteError}
                applyError={controller.editorApplyError}
                statusMessage={controller.editorStatus}
                onResizePixels={adapter.onResizePixels}
                onConvertImageToPixels={adapter.onConvertImageToPixels}
                onRequestResetBlank={controller.handleResetBlankInEditor}
                onRequestRemixPreset={controller.handleRemixPreset}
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

          <div className="border-t border-border pt-3">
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
                disabled={isBusy}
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
