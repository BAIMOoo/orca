import { useId, useMemo, useState } from 'react'
import { AlertCircle, Check, Loader2, Paintbrush, ShieldAlert } from 'lucide-react'
import {
  FORK_SPRING_GENTLE,
  ForkMotionElement,
  ForkMotionLayoutGroup,
  ForkMotionProvider
} from '@/components/fork-motion'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  readPrefersReducedMotion,
  usePrefersReducedMotion
} from '@/hooks/theme/usePrefersReducedMotion'
import { cn } from '@/lib/class-names'
import type {
  AnimePixelCategory,
  BotPixelAvatarSource,
  PixelAvatarStudioLabels,
  PixelSpriteEntry
} from './pixel-avatar-studio-contract'
import {
  formatGridBadge,
  getCategoryLabel,
  getPresetDisplayName,
  getPresetDisplaySeries
} from './pixel-avatar-studio-labels'
import { PixelAvatarMultiSizePreview, PixelAvatarPreviewCanvas } from './PixelAvatarPreviewCanvas'

const MotionSpan = ForkMotionElement.span

type GalleryCategoryFilter = AnimePixelCategory | 'all'

const CATEGORY_FILTERS: readonly GalleryCategoryFilter[] = [
  'all',
  'shonen',
  'hero',
  'heroine',
  'mascot',
  'classic'
]

export type PixelAvatarGalleryTabProps = {
  readonly animePresets: readonly PixelSpriteEntry[]
  readonly classicPresets: readonly PixelSpriteEntry[]
  readonly currentBotAvatarSource?: BotPixelAvatarSource | null
  readonly isBotReadOnlyOrOffline: boolean
  readonly isBusy: boolean
  readonly isInteractionLocked?: boolean
  readonly locale: string | undefined
  readonly labels: PixelAvatarStudioLabels
  readonly errorMessage: string | null
  readonly onApplyPreset: (entry: PixelSpriteEntry) => Promise<void>
  readonly onRemixPreset: (entry: PixelSpriteEntry) => void
}

export function PixelAvatarGalleryTab({
  animePresets,
  classicPresets,
  currentBotAvatarSource,
  isBotReadOnlyOrOffline,
  isBusy,
  isInteractionLocked = false,
  locale,
  labels,
  errorMessage,
  onApplyPreset,
  onRemixPreset
}: PixelAvatarGalleryTabProps): React.JSX.Element {
  const categoryLayoutId = useId()
  const prefersReducedMotion = usePrefersReducedMotion()
  const reduced = prefersReducedMotion || readPrefersReducedMotion()
  const allPresets = useMemo(
    () => [...animePresets, ...classicPresets],
    [animePresets, classicPresets]
  )
  const activePresetId =
    currentBotAvatarSource?.kind === 'preset' ? currentBotAvatarSource.sourceId : null

  const [category, setCategory] = useState<GalleryCategoryFilter>('all')
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    if (activePresetId && allPresets.some((item) => item.id === activePresetId)) {
      return activePresetId
    }
    return allPresets[0]?.id ?? null
  })

  const filteredPresets = useMemo(
    () =>
      category === 'all' ? allPresets : allPresets.filter((entry) => entry.category === category),
    [allPresets, category]
  )

  const categoryCounts = useMemo(() => {
    const counts: Record<GalleryCategoryFilter, number> = {
      all: allPresets.length,
      shonen: 0,
      hero: 0,
      heroine: 0,
      mascot: 0,
      classic: 0
    }
    for (const entry of allPresets) {
      counts[entry.category] += 1
    }
    return counts
  }, [allPresets])

  const isLocked = isBusy || isInteractionLocked
  const selectedEntry =
    filteredPresets.find((entry) => entry.id === selectedId) ?? filteredPresets[0] ?? null

  return (
    <div
      data-slot="pixel-avatar-gallery-tab"
      className="orca-fm-panel-in flex min-h-0 flex-1 flex-col gap-3.5 overflow-hidden"
    >
      <ForkMotionProvider>
        <ForkMotionLayoutGroup id={categoryLayoutId}>
          <div
            role="group"
            aria-label={labels.tabGallery}
            className="flex flex-wrap items-center gap-1.5"
          >
            {CATEGORY_FILTERS.map((filterKey) => {
              const isActive = category === filterKey
              const count = categoryCounts[filterKey]
              return (
                <button
                  key={filterKey}
                  type="button"
                  disabled={isLocked}
                  data-testid={`gallery-category-${filterKey}`}
                  aria-pressed={isActive}
                  onClick={() => {
                    if (!isLocked) {
                      setCategory(filterKey)
                    }
                  }}
                  className={cn(
                    'relative inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-[color,background-color,border-color,transform] duration-200 outline-none active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none motion-reduce:active:scale-100',
                    isActive
                      ? 'border-transparent text-background'
                      : 'border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground'
                  )}
                >
                  {isActive ? (
                    <MotionSpan
                      layoutId={`${categoryLayoutId}-pill`}
                      data-slot="fork-motion-slider"
                      aria-hidden="true"
                      className="pointer-events-none absolute -inset-px rounded-full border border-foreground bg-foreground"
                      transition={reduced ? { duration: 0 } : FORK_SPRING_GENTLE}
                    />
                  ) : null}
                  <span className="relative z-1">{getCategoryLabel(filterKey, labels)}</span>
                  <span className="relative z-1 font-mono text-3xs opacity-75">{count}</span>
                </button>
              )
            })}
          </div>
        </ForkMotionLayoutGroup>
      </ForkMotionProvider>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-hidden md:grid-cols-[minmax(0,1fr)_280px]">
        <div className="min-h-0 overflow-y-auto scrollbar-sleek pr-1">
          {filteredPresets.length === 0 ? (
            <div className="flex h-40 items-center justify-center rounded-xl border border-dashed border-border bg-muted/20 text-xs text-muted-foreground">
              {labels.galleryEmptyNotice}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
              {filteredPresets.map((entry) => {
                const isSelected = selectedEntry?.id === entry.id
                const isCurrent = activePresetId === entry.id
                const displayName = getPresetDisplayName(entry, locale)
                const displaySeries = getPresetDisplaySeries(entry, locale)
                return (
                  <button
                    key={entry.id}
                    type="button"
                    disabled={isLocked}
                    data-testid={`gallery-card-${entry.id}`}
                    data-active-bot={isCurrent ? 'true' : 'false'}
                    aria-pressed={isSelected}
                    onClick={() => {
                      if (!isLocked) {
                        setSelectedId(entry.id)
                      }
                    }}
                    className={cn(
                      'group relative flex cursor-pointer flex-col items-center gap-2 rounded-xl border p-2.5 text-center transition-[color,background-color,border-color,box-shadow,transform] duration-200 outline-none hover:-translate-y-0.5 active:translate-y-0 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none motion-reduce:hover:translate-y-0',
                      isSelected
                        ? 'border-foreground/60 bg-accent/60 shadow-xs'
                        : 'border-border bg-card hover:border-muted-foreground/40 hover:bg-accent/35'
                    )}
                  >
                    {isCurrent ? (
                      <Badge variant="accountTag" className="absolute top-1.5 left-1.5">
                        {labels.activeOnBotTag}
                      </Badge>
                    ) : null}

                    <div className="relative mt-1 flex items-end justify-center">
                      <PixelAvatarPreviewCanvas sprite={entry} size={64} />
                      <span className="absolute -right-2 -bottom-1 rounded-md bg-background p-0.5 shadow-xs ring-1 ring-border">
                        <PixelAvatarPreviewCanvas sprite={entry} size={24} />
                      </span>
                    </div>

                    <div className="w-full min-w-0 pt-0.5">
                      <div className="truncate text-xs font-medium text-foreground">
                        {displayName}
                      </div>
                      <div className="truncate text-2xs text-muted-foreground">{displaySeries}</div>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <aside className="flex min-h-0 flex-col gap-3 overflow-y-auto scrollbar-sleek rounded-xl border border-border bg-muted/20 p-3.5">
          {selectedEntry ? (
            <>
              <div key={selectedEntry.id} className="orca-fm-fade-up flex items-center gap-3">
                <PixelAvatarPreviewCanvas sprite={selectedEntry} size={48} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <h3 className="truncate text-sm font-semibold text-foreground">
                      {getPresetDisplayName(selectedEntry, locale)}
                    </h3>
                    {activePresetId === selectedEntry.id ? (
                      <Badge variant="success">{labels.activeOnBotTag}</Badge>
                    ) : null}
                  </div>
                  <p className="truncate text-xs text-muted-foreground">
                    {getPresetDisplaySeries(selectedEntry, locale)}
                  </p>
                  <div className="mt-1 flex items-center gap-1.5">
                    <Badge variant="compactOutline">
                      {getCategoryLabel(selectedEntry.category, labels)}
                    </Badge>
                    <Badge variant="compactMuted">{formatGridBadge(selectedEntry.gridSize)}</Badge>
                  </div>
                </div>
              </div>

              <PixelAvatarMultiSizePreview sprite={selectedEntry} labels={labels} />

              {isBotReadOnlyOrOffline ? (
                <div
                  role="status"
                  className="orca-fm-fade-up flex items-start gap-2 rounded-lg border border-status-warning-border bg-status-warning-background px-2.5 py-2 text-2xs text-status-warning-text"
                >
                  <ShieldAlert className="mt-0.5 size-3.5 shrink-0" />
                  <span>{labels.readOnlyOrOfflineNotice}</span>
                </div>
              ) : null}

              {errorMessage ? (
                <div
                  role="alert"
                  className="orca-fm-fade-up flex items-start gap-2 rounded-lg border border-destructive/45 bg-destructive/10 px-2.5 py-2 text-2xs text-foreground"
                >
                  <AlertCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" />
                  <span>{errorMessage}</span>
                </div>
              ) : null}

              <div className="mt-auto flex flex-col gap-2 pt-1">
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  disabled={isBotReadOnlyOrOffline || isLocked}
                  onClick={() => void onApplyPreset(selectedEntry)}
                  className="w-full"
                >
                  {isBusy ? (
                    <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
                  ) : (
                    <Check className="size-4" />
                  )}
                  {isBusy ? labels.actionApplying : labels.actionApplyToBot}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isLocked}
                  onClick={() => onRemixPreset(selectedEntry)}
                  className="w-full"
                >
                  <Paintbrush className="size-4" />
                  {labels.actionRemixInEditor}
                </Button>
              </div>
            </>
          ) : null}
        </aside>
      </div>
    </div>
  )
}
