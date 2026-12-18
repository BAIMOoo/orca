import { Suspense, type ComponentProps } from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { useForkPresence } from '@/components/fork-motion'
import type PixelAvatarStudioHost from './PixelAvatarStudioHost'

const Studio = lazyWithRetry(() => import('./PixelAvatarStudioHost'))

type Props = ComponentProps<typeof PixelAvatarStudioHost>

export function LazyPixelAvatarStudioHost({
  open,
  bot,
  picker,
  onClose
}: Omit<Props, 'bot' | 'open'> & {
  open?: boolean
  bot?: Props['bot'] | null
}): React.JSX.Element | null {
  const isOpen = open ?? Boolean(bot || picker)
  const { present, state, onAnimationEnd } = useForkPresence(isOpen)
  if (!present) {
    return null
  }
  return (
    <div className="contents" data-testid="pixel-avatar-studio-presence" data-fm-state={state}>
      <Suspense fallback={null}>
        <Studio
          open={isOpen}
          bot={bot ?? undefined}
          picker={picker}
          onClose={onClose}
          presenceState={state}
          onExitAnimationEnd={onAnimationEnd}
        />
      </Suspense>
    </div>
  )
}
