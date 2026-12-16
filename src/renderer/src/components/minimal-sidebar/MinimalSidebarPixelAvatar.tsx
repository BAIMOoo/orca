import React, { useCallback, useMemo, useSyncExternalStore } from 'react'
import { cn } from '@/lib/class-names'
import { readBots, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import type { BotOnHost } from '@/lib/bot-hosts'
import { parseBotAvatar } from '../../../../shared/bot-avatar'
import type { Bot } from '../../../../shared/bot-types'
import { botFallback } from '../../../../shared/bots/bot-avatar-fallback'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { useBotAvatarUploadSrc } from '../bots/bot-avatar-image'
import { resolveBotAvatarPresentation, resolvePixelAvatarSpec } from '../bots/bot-pixel-avatars'
import {
  isLocallyTrackedPixelUpload,
  useBotPixelAvatarSource
} from '../pixel-avatars/pixel-avatar-library-store'

export { resolvePixelAvatarSpec }

type MinimalSidebarAvatarBot = Pick<Bot, 'id' | 'avatar'> &
  Partial<Pick<Bot, 'name' | 'avatarColor' | 'avatarOutfit'>> &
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
  const parsed = resolvedBot ? parseBotAvatar(resolvedBot.avatar) : null
  const uploadSrc = useBotAvatarUploadSrc(resolvedBot ?? NO_UPLOAD_BOT)
  const sourceHostId = resolvedBot?.hostId ?? hostId ?? LOCAL_EXECUTION_HOST_ID
  const sourceBotId = resolvedBot?.id ?? botId
  const pixelSource = useBotPixelAvatarSource(sourceHostId, sourceBotId)
  const presentation = resolveBotAvatarPresentation(botId, parsed, true, uploadSrc)
  const spec = useMemo(() => resolvePixelAvatarSpec(botId), [botId])

  if (presentation.kind === 'upload' && presentation.src) {
    return (
      <img
        src={presentation.src}
        alt=""
        aria-hidden="true"
        draggable={false}
        width={size}
        height={size}
        style={{
          width: size,
          height: size,
          objectFit: 'cover',
          imageRendering:
            pixelSource &&
            isLocallyTrackedPixelUpload(sourceHostId, sourceBotId, resolvedBot?.avatar)
              ? 'pixelated'
              : 'auto'
        }}
        className={cn('orca-ms-pixel-avatar', muted && 'is-muted')}
        data-pixel-avatar={botId}
        data-avatar-source="upload"
      />
    )
  }

  if (presentation.kind === 'emoji' || presentation.kind === 'upload') {
    const fallback =
      presentation.kind === 'emoji'
        ? presentation.emoji
        : botFallback({ name: resolvedBot?.name ?? '', avatar: resolvedBot?.avatar ?? null })
    const fontSize = size === 16 ? 10 : size === 20 ? 11 : 12
    return (
      <span
        aria-hidden="true"
        style={{
          width: size,
          height: size,
          fontSize,
          lineHeight: 1,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center'
        }}
        className={cn(
          'orca-ms-pixel-avatar shrink-0 overflow-hidden bg-muted font-semibold text-foreground select-none',
          muted && 'is-muted'
        )}
        data-pixel-avatar={botId}
        data-avatar-source={presentation.kind === 'emoji' ? 'emoji' : 'upload-pending'}
      >
        {fallback}
      </span>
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
