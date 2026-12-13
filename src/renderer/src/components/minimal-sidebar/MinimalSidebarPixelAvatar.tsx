import React, { useCallback, useMemo, useSyncExternalStore } from 'react'
import { cn } from '@/lib/class-names'
import { readBots, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import type { BotOnHost } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { useBotAvatarUploadSrc } from '../bots/bot-avatar-image'
import { resolvePixelAvatarSpec } from '../bots/bot-pixel-avatars'

export { resolvePixelAvatarSpec }

type MinimalSidebarAvatarBot = Pick<Bot, 'id' | 'avatar' | 'avatarColor' | 'avatarOutfit'> &
  BotOnHost

const NO_UPLOAD_BOT: MinimalSidebarAvatarBot = {
  id: '',
  hostId: LOCAL_EXECUTION_HOST_ID,
  avatar: null
}

const subscribeNothing = (): (() => void) => () => {}

function findCatalogBot(bots: readonly Bot[], botId: string, hostId?: ExecutionHostId): Bot | null {
  if (!botId) {
    return null
  }
  if (hostId) {
    return bots.find((entry) => entry.id === botId && entry.hostId === hostId) ?? null
  }
  let match: Bot | null = null
  for (const entry of bots) {
    if (entry.id !== botId) {
      continue
    }
    if (match !== null) {
      return null
    }
    match = entry
  }
  return match
}

export const MinimalSidebarPixelAvatar = React.memo(function MinimalSidebarPixelAvatar({
  botId,
  bot,
  hostId,
  size = 24,
  muted = false
}: {
  botId: string
  bot?: MinimalSidebarAvatarBot
  hostId?: ExecutionHostId
  size?: 16 | 20 | 24
  muted?: boolean
}): React.JSX.Element {
  const getCatalogBot = useCallback(
    () => (bot ? null : findCatalogBot(readBots(), botId, hostId)),
    [bot, botId, hostId]
  )
  const catalogBot = useSyncExternalStore(
    bot ? subscribeNothing : subscribeToBotChanges,
    getCatalogBot,
    getCatalogBot
  )
  const resolvedBot = bot ?? catalogBot
  const uploadSrc = useBotAvatarUploadSrc(resolvedBot ?? NO_UPLOAD_BOT)
  const spec = useMemo(() => resolvePixelAvatarSpec(botId), [botId])

  if (uploadSrc) {
    return (
      <img
        src={uploadSrc}
        alt=""
        aria-hidden="true"
        draggable={false}
        width={size}
        height={size}
        style={{ width: size, height: size, objectFit: 'cover', imageRendering: 'auto' }}
        className={cn('orca-ms-pixel-avatar', muted && 'is-muted')}
        data-pixel-avatar={botId}
        data-avatar-source="upload"
      />
    )
  }

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 12 12"
      width={size}
      height={size}
      shapeRendering="crispEdges"
      className={cn('orca-ms-pixel-avatar', muted && 'is-muted')}
      data-pixel-avatar={botId}
      data-pixel-sprite={spec.spriteId}
    >
      <rect x={0} y={0} width={12} height={12} fill={spec.bg} />
      {spec.rects.map((rect) => (
        <rect
          key={`${rect.y}-${rect.x}`}
          x={rect.x}
          y={rect.y}
          width={rect.width}
          height={1}
          fill={rect.fill}
        />
      ))}
    </svg>
  )
})
