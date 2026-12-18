import React, { useState } from 'react'
import { useForkPresence } from '@/components/fork-motion'
import type { Bot } from '../../../../shared/bot-types'
import { MinimalSidebarHoverPeek, type MinimalSidebarPeekState } from './MinimalSidebarHoverPeek'

export type MinimalSidebarHoverPeekPresenceProps = {
  peek: MinimalSidebarPeekState | null
  immediateDismiss?: boolean
  onOpenAttributedItem?: (bot: Bot, uid: string) => void
  onMouseEnter?: () => void
  onMouseLeave?: () => void
  onFocusIn?: () => void
  onFocusOut?: (event: React.FocusEvent<HTMLDivElement>) => void
}

function MinimalSidebarHoverPeekPresenceInner({
  peek,
  onOpenAttributedItem,
  onMouseEnter,
  onMouseLeave,
  onFocusIn,
  onFocusOut
}: Omit<MinimalSidebarHoverPeekPresenceProps, 'immediateDismiss'>): React.JSX.Element | null {
  const { present, state, onAnimationEnd } = useForkPresence(Boolean(peek))
  const [retainedPeek, setRetainedPeek] = useState<MinimalSidebarPeekState | null>(peek)

  if (peek !== null && peek !== retainedPeek) {
    setRetainedPeek(peek)
  }

  const activePeek = peek ?? (present ? retainedPeek : null)
  if (!present || !activePeek) {
    return null
  }

  return (
    <MinimalSidebarHoverPeek
      peek={activePeek}
      presenceState={state}
      onPresenceAnimationEnd={onAnimationEnd}
      onOpenAttributedItem={onOpenAttributedItem}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onFocusIn={onFocusIn}
      onFocusOut={onFocusOut}
    />
  )
}

export function MinimalSidebarHoverPeekPresence({
  peek,
  immediateDismiss = false,
  ...rest
}: MinimalSidebarHoverPeekPresenceProps): React.JSX.Element | null {
  if (!peek && immediateDismiss) {
    return null
  }
  return <MinimalSidebarHoverPeekPresenceInner peek={peek} {...rest} />
}
