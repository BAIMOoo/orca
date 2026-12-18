import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Check, ImageUp, Loader2, RotateCcw, Upload } from 'lucide-react'
import { RASTER_IMAGE_PREVIEW_TOO_LARGE_ERROR } from '../../../../../shared/file-preview/raster-image-preview-limits'
import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { cn } from '@/lib/class-names'
import type {
  ImageCropParams,
  ImageQuantizeMode,
  PixelAvatarStudioAdapter,
  PixelAvatarStudioLabels,
  PixelGridSize,
  PixelMatrix
} from './pixel-avatar-studio-contract'
import {
  decodeLocalBitmapFile,
  inspectImportImageHeader,
  type DecodedImportImage
} from './pixel-import-decode'
import {
  fallbackConvertImageToPixels,
  validateImportImageFile,
  type ImageFileRejectionReason
} from './pixel-import-quantize'
import { PixelAvatarPreviewCanvas } from './PixelAvatarPreviewCanvas'

export type { DecodedImportImage } from './pixel-import-decode'

const CROP_PREVIEW_SIZE = 144

function rejectionReasonMessage(
  reason: ImageFileRejectionReason,
  labels: PixelAvatarStudioLabels
): string {
  switch (reason) {
    case 'too_large':
      return labels.importErrTooLarge
    case 'svg_rejected':
      return labels.importErrSvgRejected
    case 'invalid_type':
      return labels.importErrInvalidType
  }
}

async function loadValidatedImportImage(
  file: File,
  labels: PixelAvatarStudioLabels,
  decodeImageFile?: (file: File) => Promise<DecodedImportImage>
): Promise<
  | { readonly ok: true; readonly decoded: DecodedImportImage }
  | { readonly ok: false; readonly errorMessage: string }
> {
  try {
    const header = await inspectImportImageHeader(file)
    if (!header.ok) {
      if (header.reason === 'dimensions_too_large') {
        return { ok: false, errorMessage: labels.importErrDimensionsTooLarge }
      }
      if (!decodeImageFile) {
        return { ok: false, errorMessage: labels.importErrDecodeFailed }
      }
    }
    const decoder = decodeImageFile ?? decodeLocalBitmapFile
    const decoded = await decoder(file)
    return { ok: true, decoded }
  } catch (error) {
    if (error instanceof Error && error.message === RASTER_IMAGE_PREVIEW_TOO_LARGE_ERROR) {
      return { ok: false, errorMessage: labels.importErrDimensionsTooLarge }
    }
    return { ok: false, errorMessage: labels.importErrDecodeFailed }
  }
}

export type PixelAvatarImageImportPanelProps = {
  readonly gridSize: PixelGridSize
  readonly labels: PixelAvatarStudioLabels
  readonly disabled?: boolean
  readonly onConvertImageToPixels?: PixelAvatarStudioAdapter['onConvertImageToPixels']
  readonly decodeImageFile?: (file: File) => Promise<DecodedImportImage>
  readonly onConfirmPixels: (pixels: PixelMatrix) => void
  readonly onCancel: () => void
}

const QUANTIZE_OPTIONS: readonly ImageQuantizeMode[] = ['original', '16', '8']

export function PixelAvatarImageImportPanel({
  gridSize,
  labels,
  disabled = false,
  onConvertImageToPixels,
  decodeImageFile,
  onConfirmPixels,
  onCancel
}: PixelAvatarImageImportPanelProps): React.JSX.Element {
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const cropCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const decodeRequestIdRef = useRef(0)
  const [decoded, setDecoded] = useState<DecodedImportImage | null>(null)
  const [errorText, setErrorText] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [crop, setCrop] = useState<ImageCropParams>({ zoom: 1, offsetX: 0, offsetY: 0 })
  const [quantizeMode, setQuantizeMode] = useState<ImageQuantizeMode>('16')

  useEffect(() => {
    return () => {
      decodeRequestIdRef.current += 1
    }
  }, [])

  const pixelPreview = useMemo<PixelMatrix | null>(() => {
    if (!decoded) {
      return null
    }
    const converter = onConvertImageToPixels ?? fallbackConvertImageToPixels
    return converter({
      rgba: decoded.rgba,
      width: decoded.width,
      height: decoded.height,
      gridSize,
      crop,
      quantizeMode
    })
  }, [crop, decoded, gridSize, onConvertImageToPixels, quantizeMode])

  useEffect(() => {
    const canvas = cropCanvasRef.current
    if (!canvas || !decoded) {
      return
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      return
    }
    ctx.clearRect(0, 0, CROP_PREVIEW_SIZE, CROP_PREVIEW_SIZE)
    const srcCanvas = document.createElement('canvas')
    srcCanvas.width = decoded.width
    srcCanvas.height = decoded.height
    const srcCtx = srcCanvas.getContext('2d')
    if (!srcCtx || typeof ImageData === 'undefined') {
      return
    }
    const copied = new Uint8ClampedArray(decoded.rgba)
    srcCtx.putImageData(new ImageData(copied, decoded.width, decoded.height), 0, 0)

    const minSide = Math.min(decoded.width, decoded.height)
    const cropSide = minSide / Math.max(1, crop.zoom)
    const maxShiftX = Math.max(0, (decoded.width - cropSide) / 2)
    const maxShiftY = Math.max(0, (decoded.height - cropSide) / 2)
    const sx = decoded.width / 2 + crop.offsetX * maxShiftX - cropSide / 2
    const sy = decoded.height / 2 + crop.offsetY * maxShiftY - cropSide / 2

    ctx.imageSmoothingEnabled = true
    ctx.drawImage(srcCanvas, sx, sy, cropSide, cropSide, 0, 0, CROP_PREVIEW_SIZE, CROP_PREVIEW_SIZE)
  }, [crop, decoded])

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || disabled) {
      return
    }
    const requestId = decodeRequestIdRef.current + 1
    decodeRequestIdRef.current = requestId

    const rejection = validateImportImageFile(file)
    if (rejection) {
      setDecoded(null)
      setIsLoading(false)
      setErrorText(rejectionReasonMessage(rejection, labels))
      return
    }

    setDecoded(null)
    setErrorText(null)
    setIsLoading(true)
    const outcome = await loadValidatedImportImage(file, labels, decodeImageFile)
    if (decodeRequestIdRef.current !== requestId) {
      return
    }
    setIsLoading(false)
    if (!outcome.ok) {
      setErrorText(outcome.errorMessage)
      return
    }
    setDecoded(outcome.decoded)
    setCrop({ zoom: 1, offsetX: 0, offsetY: 0 })
  }

  const quantizeLabel = (mode: ImageQuantizeMode): string => {
    switch (mode) {
      case 'original':
        return labels.importQuantizeOriginal
      case '16':
        return labels.importQuantize16
      case '8':
        return labels.importQuantize8
    }
  }

  const controlsLocked = isLoading || disabled

  return (
    <div
      data-slot="pixel-avatar-image-import-panel"
      className="orca-fm-panel-in flex flex-col gap-4 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-foreground">{labels.importPanelHeading}</h3>
          <p className="text-xs text-muted-foreground">{labels.importPanelHint}</p>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            data-testid="pixel-image-import-input"
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
            className="hidden"
            onChange={handleFileChange}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="pixel-image-import-pick-button"
            disabled={controlsLocked}
            onClick={() => fileInputRef.current?.click()}
          >
            {isLoading ? (
              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
            ) : (
              <Upload className="size-3.5" />
            )}
            {decoded ? labels.importChangeImage : labels.importChooseImage}
          </Button>
        </div>
      </div>

      {errorText ? (
        <div
          role="alert"
          className="orca-fm-fade-up flex items-start gap-2 rounded-lg border border-destructive/45 bg-destructive/10 px-3 py-2 text-xs text-foreground"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
          <span>{errorText}</span>
        </div>
      ) : null}

      {decoded && pixelPreview && !isLoading ? (
        <div className="orca-fm-panel-in grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_220px]">
          <div className="flex flex-col gap-3.5">
            <div className="flex flex-wrap items-center gap-4">
              <div className="relative overflow-hidden rounded-lg border border-border bg-muted/40">
                <canvas
                  ref={cropCanvasRef}
                  width={CROP_PREVIEW_SIZE}
                  height={CROP_PREVIEW_SIZE}
                  className="block size-[144px]"
                />
                <span className="pointer-events-none absolute inset-0 rounded-lg ring-1 ring-border ring-inset" />
              </div>

              <div className="flex min-w-0 flex-1 flex-col gap-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">{labels.importZoomField}</span>
                    <span className="font-mono text-2xs text-foreground">
                      {`${crop.zoom.toFixed(1)}×`}
                    </span>
                  </div>
                  <Slider
                    min={1}
                    max={4}
                    step={0.1}
                    disabled={controlsLocked}
                    value={[crop.zoom]}
                    thumbLabels={[labels.importZoomField]}
                    onValueChange={(values) =>
                      setCrop((prev) => ({ ...prev, zoom: values[0] ?? prev.zoom }))
                    }
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">{labels.importOffsetXField}</span>
                    <span className="font-mono text-2xs text-foreground">
                      {`${Math.round(crop.offsetX * 100)}%`}
                    </span>
                  </div>
                  <Slider
                    min={-1}
                    max={1}
                    step={0.05}
                    disabled={controlsLocked}
                    value={[crop.offsetX]}
                    thumbLabels={[labels.importOffsetXField]}
                    onValueChange={(values) =>
                      setCrop((prev) => ({ ...prev, offsetX: values[0] ?? prev.offsetX }))
                    }
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">{labels.importOffsetYField}</span>
                    <span className="font-mono text-2xs text-foreground">
                      {`${Math.round(crop.offsetY * 100)}%`}
                    </span>
                  </div>
                  <Slider
                    min={-1}
                    max={1}
                    step={0.05}
                    disabled={controlsLocked}
                    value={[crop.offsetY]}
                    thumbLabels={[labels.importOffsetYField]}
                    onValueChange={(values) =>
                      setCrop((prev) => ({ ...prev, offsetY: values[0] ?? prev.offsetY }))
                    }
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground">
                {labels.importQuantizeHeading}
              </span>
              <div className="inline-flex flex-wrap rounded-md border border-border bg-muted/60 p-0.5">
                {QUANTIZE_OPTIONS.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    disabled={controlsLocked}
                    aria-pressed={quantizeMode === mode}
                    onClick={() => setQuantizeMode(mode)}
                    className={cn(
                      'cursor-pointer rounded px-2.5 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none',
                      quantizeMode === mode
                        ? 'bg-background text-foreground shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {quantizeLabel(mode)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-col items-center justify-between gap-3 rounded-lg border border-border bg-muted/25 p-3">
            <span className="text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
              {labels.importPreviewHeading}
            </span>
            <div className="flex items-end gap-3">
              <PixelAvatarPreviewCanvas pixels={pixelPreview} size={96} />
              <PixelAvatarPreviewCanvas pixels={pixelPreview} size={24} />
            </div>
            <span className="max-w-full truncate font-mono text-3xs text-muted-foreground">
              {`${decoded.fileName} · ${gridSize}×${gridSize}`}
            </span>
          </div>
        </div>
      ) : (
        <button
          type="button"
          data-testid="pixel-image-import-empty-button"
          disabled={controlsLocked}
          onClick={() => fileInputRef.current?.click()}
          className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-muted/20 px-4 py-10 text-center transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none"
        >
          {isLoading ? (
            <Loader2 className="size-7 animate-spin text-muted-foreground motion-reduce:animate-none" />
          ) : (
            <ImageUp className="size-7 text-muted-foreground" />
          )}
          <span className="text-sm font-medium text-foreground">
            {isLoading ? labels.importDecodingNotice : labels.importChooseImage}
          </span>
          <span className="text-xs text-muted-foreground">{labels.importPanelHint}</span>
        </button>
      )}

      <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={() => {
            decodeRequestIdRef.current += 1
            onCancel()
          }}
        >
          <RotateCcw className="size-3.5" />
          {labels.importCancel}
        </Button>
        <Button
          type="button"
          variant="default"
          size="sm"
          disabled={!pixelPreview || controlsLocked}
          onClick={() => {
            if (pixelPreview && !controlsLocked) {
              onConfirmPixels(pixelPreview)
            }
          }}
        >
          <Check className="size-3.5" />
          {labels.importConfirmToCanvas}
        </Button>
      </div>
    </div>
  )
}
