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

function PixelAvatarStudioDialogBody(props: PixelAvatarStudioDialogProps): React.JSX.Element {
  const { adapter, botName, onOpenChange } = props
  const controller = usePixelAvatarStudioController(props)
  const { labels, isBusy, isResetting, isReadOnlyOrOffline } = controller
  const resetDisabled =
    !adapter.canResetToDefault || isReadOnlyOrOffline || !adapter.onResetToDefault || isBusy

  return (
    <DialogContent
      showCloseButton
      busy={isBusy}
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

        <Tabs
          value={controller.activeTab}
          onValueChange={(nextValue) => {
            if (isStudioTab(nextValue)) {
              controller.setActiveTab(nextValue)
            }
          }}
          className="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <TabsList>
              <TabsTrigger value="gallery" data-testid="studio-tab-gallery">
                <Grid2x2 className="size-3.5" />
                {labels.tabGallery}
              </TabsTrigger>
              <TabsTrigger value="editor" data-testid="studio-tab-editor">
                <Paintbrush className="size-3.5" />
                {labels.tabEditor}
              </TabsTrigger>
              <TabsTrigger value="library" data-testid="studio-tab-library">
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

          <TabsContent value="editor" className="mt-3 flex min-h-0 flex-1 flex-col overflow-hidden">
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
              onExportLibraryJson={adapter.onExportLibraryJson}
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
              locale={controller.activeLocale}
              labels={labels}
              applyError={controller.libraryApplyError}
              onApplyCustomItem={controller.handleApplyLibraryItem}
              onEditCustomItem={controller.handleEditCustomItem}
              onCreateBlank={controller.handleCreateBlank}
              onRenameCustomItem={adapter.onRenameCustomAvatar}
              onDeleteCustomItem={adapter.onDeleteCustomAvatar}
              onExportSinglePng={adapter.onExportSinglePng}
              onExportLibraryJson={adapter.onExportLibraryJson}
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
                  className="inline-flex items-center gap-1.5 text-xs text-destructive"
                >
                  <AlertCircle className="size-3.5 shrink-0" />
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
              onClick={() => onOpenChange(false)}
            >
              {labels.actionClose}
            </Button>
          </DialogFooter>
        </div>
      </TooltipProvider>
    </DialogContent>
  )
}

export function PixelAvatarStudioDialog(props: PixelAvatarStudioDialogProps): React.JSX.Element {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open ? <PixelAvatarStudioDialogBody {...props} /> : null}
    </Dialog>
  )
}
