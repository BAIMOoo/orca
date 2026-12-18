import { useId } from 'react'
import { FolderHeart, Grid2x2, Paintbrush } from 'lucide-react'
import {
  FORK_SPRING_GENTLE,
  ForkMotionElement,
  ForkMotionLayoutGroup,
  ForkMotionProvider
} from '@/components/fork-motion'
import { Badge } from '@/components/ui/badge'
import { TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  readPrefersReducedMotion,
  usePrefersReducedMotion
} from '@/hooks/theme/usePrefersReducedMotion'
import type { PixelAvatarStudioLabels, PixelAvatarStudioTab } from './pixel-avatar-studio-contract'

const MotionSpan = ForkMotionElement.span

export type PixelAvatarStudioTabsBarProps = {
  readonly activeTab: PixelAvatarStudioTab
  readonly isWorkspaceLocked: boolean
  readonly customLibraryCount: number
  readonly labels: PixelAvatarStudioLabels
}

export function PixelAvatarStudioTabsBar({
  activeTab,
  isWorkspaceLocked,
  customLibraryCount,
  labels
}: PixelAvatarStudioTabsBarProps): React.JSX.Element {
  const layoutId = useId()
  const prefersReducedMotion = usePrefersReducedMotion()
  const reduced = prefersReducedMotion || readPrefersReducedMotion()
  const sliderTransition = reduced ? { duration: 0 } : FORK_SPRING_GENTLE

  const renderSlider = (tab: PixelAvatarStudioTab) =>
    activeTab === tab ? (
      <MotionSpan
        layoutId={`${layoutId}-tab-thumb`}
        data-slot="fork-motion-slider"
        aria-hidden="true"
        className="orca-pa-tab-thumb pointer-events-none absolute inset-0 rounded-md border border-transparent bg-background shadow-sm dark:border-input dark:bg-input/30"
        transition={sliderTransition}
      />
    ) : null

  return (
    <div className="orca-pa-tabs-wrap max-w-full">
      <ForkMotionProvider>
        <ForkMotionLayoutGroup id={layoutId}>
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
              {renderSlider('gallery')}
              <span className="relative z-1 inline-flex items-center gap-1.5">
                <Grid2x2 className="size-3.5" />
                {labels.tabGallery}
              </span>
            </TabsTrigger>
            <TabsTrigger
              value="editor"
              disabled={isWorkspaceLocked}
              data-testid="studio-tab-editor"
              className="h-8 flex-none"
            >
              {renderSlider('editor')}
              <span className="relative z-1 inline-flex items-center gap-1.5">
                <Paintbrush className="size-3.5" />
                {labels.tabEditor}
              </span>
            </TabsTrigger>
            <TabsTrigger
              value="library"
              disabled={isWorkspaceLocked}
              data-testid="studio-tab-library"
              className="h-8 flex-none"
            >
              {renderSlider('library')}
              <span className="relative z-1 inline-flex items-center gap-1.5">
                <FolderHeart className="size-3.5" />
                {labels.tabLibrary}
                <Badge variant="compactMuted">{customLibraryCount}</Badge>
              </span>
            </TabsTrigger>
          </TabsList>
        </ForkMotionLayoutGroup>
      </ForkMotionProvider>
    </div>
  )
}
