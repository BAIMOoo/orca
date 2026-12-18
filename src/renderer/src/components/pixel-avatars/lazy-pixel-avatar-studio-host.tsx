import { Suspense, type ComponentProps } from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { useForkPresence } from '@/components/fork-motion'
import type PixelAvatarStudioHost from './PixelAvatarStudioHost'
import { useStudioReturnFocus } from './ui/use-studio-return-focus'
import { useFrozenStudioSession } from './use-frozen-studio-session'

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
  const { effectiveBot, effectivePicker, sessionKey } = useFrozenStudioSession({
    open: isOpen,
    present,
    bot: bot ?? undefined,
    picker
  })
  useStudioReturnFocus({
    open: isOpen,
    present,
    sessionKey,
    botName: effectiveBot?.name
  })

  if (!present) {
    return null
  }
  return (
    <div className="contents" data-testid="pixel-avatar-studio-presence" data-fm-state={state}>
      <Suspense fallback={null}>
        <Studio
          open={isOpen}
          bot={effectiveBot}
          picker={effectivePicker}
          onClose={onClose}
          presenceState={state}
          onExitAnimationEnd={onAnimationEnd}
          sessionKey={sessionKey}
          returnFocusManagedByHost
        />
      </Suspense>
    </div>
  )
}
