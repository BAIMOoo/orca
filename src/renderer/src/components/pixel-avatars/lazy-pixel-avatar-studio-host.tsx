import { Suspense, type ComponentProps } from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import type PixelAvatarStudioHost from './PixelAvatarStudioHost'

const Studio = lazyWithRetry(() => import('./PixelAvatarStudioHost'))

type Props = ComponentProps<typeof PixelAvatarStudioHost>

export function LazyPixelAvatarStudioHost({
  bot,
  picker,
  onClose
}: Omit<Props, 'bot'> & { bot?: Props['bot'] | null }): React.JSX.Element | null {
  return bot || picker ? (
    <Suspense fallback={null}>
      <Studio bot={bot ?? undefined} picker={picker} onClose={onClose} />
    </Suspense>
  ) : null
}
