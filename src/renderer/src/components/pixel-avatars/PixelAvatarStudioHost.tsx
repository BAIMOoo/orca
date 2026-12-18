import type React from 'react'
import { useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { useForkPresence, type ForkPresenceState } from '@/components/fork-motion'
import { pictureTint, rememberPictureTint } from '@/components/bots/avatar-picture-tint'
import {
  beginBotPictureOp,
  noteBotPictureChoice,
  noteBotPictureSaved
} from '@/components/bots/bot-picture-ops'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { decodeBase64Bytes } from '@/lib/base64-bytes'
import { updateBot, uploadBotAvatar } from '@/lib/bot-catalog'
import { readHostBots, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { botRefKey } from '@/lib/bot-hosts'
import { useSharedBotHostOf } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { isUploadAvatar } from '../../../../shared/bot-avatar'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { bytesToHex } from '../../../../shared/hashing/orca-hook-content-hash'
import { sha256 } from '../../../../shared/hashing/sha256'
import { ANIME_GALLERY_SPRITES, CLASSIC_PIXEL_SPRITES } from './anime-pixel-gallery'
import {
  cropAndConvertImageToPixels,
  encodePixelAvatarPng576,
  resizePixelMatrix
} from './pixel-avatar-codec'
import {
  exportPixelAvatarLibrary,
  exportPixelAvatarPng,
  readPixelAvatarLibraryFile
} from './pixel-avatar-file-export'
import {
  clearBotPixelAvatarSource,
  createCustomAvatar,
  deleteCustomAvatar,
  getCustomAvatarLibrary,
  importCustomAvatars,
  overwriteCustomAvatar,
  recordBotPixelAvatarSource,
  renameCustomAvatar,
  useBotPixelAvatarSource,
  useCustomAvatarLibrary
} from './pixel-avatar-library-store'
import type {
  PixelLibraryWriteError,
  PixelLibraryWriteResult,
  PixelMatrix
} from './pixel-avatar-types'
import { PixelAvatarStudioDialog } from './ui/PixelAvatarStudioDialog'
import type { PixelAvatarStudioAdapter } from './ui/pixel-avatar-studio-contract'
import { useFrozenStudioSession } from './use-frozen-studio-session'
import { usePixelAvatarStudioLabels } from './use-pixel-avatar-studio-labels'

type Props = {
  open?: boolean
  onClose: () => void
  bot?: Bot
  picker?: {
    onUpload: (png: string) => void
    resetDraft?: () => void
  }
  presenceState?: ForkPresenceState
  onExitAnimationEnd?: (event: React.AnimationEvent<HTMLDivElement>) => void
  sessionKey?: string
  returnFocusManagedByHost?: boolean
}

function uploadVersion(png: string): string {
  return `upload:${bytesToHex(sha256(decodeBase64Bytes(png)).subarray(0, 8))}`
}

function tintFromPixels(pixels: PixelMatrix): string | null {
  const rgba = new Uint8ClampedArray(pixels.length ** 2 * 4)
  for (const [index, color] of pixels.flat().entries()) {
    if (color !== null) {
      const rgb = Number.parseInt(color.slice(1), 16)
      rgba.set([rgb >>> 16, (rgb >>> 8) & 255, rgb & 255, 255], index * 4)
    }
  }
  return pictureTint(rgba, pixels.length)
}

async function writeBotPicture(bot: Bot, write: () => Promise<Bot>): Promise<Bot> {
  const key = botRefKey(bot)
  noteBotPictureChoice(key)
  const op = beginBotPictureOp(key)
  let saved: Bot | null = null
  try {
    saved = await write()
    return saved
  } finally {
    noteBotPictureSaved(key, saved)
    op.end()
  }
}

export default function PixelAvatarStudioHost({
  open = true,
  bot: incomingBot,
  picker: incomingPicker,
  onClose,
  presenceState,
  onExitAnimationEnd,
  sessionKey: externalSessionKey,
  returnFocusManagedByHost
}: Props): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const labels = usePixelAvatarStudioLabels()
  const ownPresence = useForkPresence(open)
  const resolvedPresent = presenceState !== undefined ? true : ownPresence.present
  const frozenSession = useFrozenStudioSession({
    open,
    present: resolvedPresent,
    bot: incomingBot,
    picker: incomingPicker
  })
  const initialBot = externalSessionKey ? incomingBot : frozenSession.effectiveBot
  const picker = externalSessionKey ? incomingPicker : frozenSession.effectivePicker
  const resolvedSessionKey = externalSessionKey ?? frozenSession.sessionKey
  const hostId = initialBot?.hostId ?? LOCAL_EXECUTION_HOST_ID
  const botId = initialBot?.id ?? ''
  const readBot = (): Bot | undefined =>
    initialBot && (readHostBots(hostId).find((entry) => entry.id === botId) ?? initialBot)
  const bot = useSyncExternalStore(subscribeToBotChanges, readBot, readBot)
  const offline = useBotHostOffline(hostId)
  const shared = useSharedBotHostOf(hostId)
  const unavailable = !!bot && (offline || shared !== null)
  const source = useBotPixelAvatarSource(hostId, botId)
  const library = useCustomAvatarLibrary()

  const reportSourceWrite = (result: PixelLibraryWriteResult): void => {
    if (!result.ok) {
      toast.error(
        t(
          'pixelAvatars.sourceWriteFailed',
          'The avatar changed, but its editable pixel source could not be updated.'
        )
      )
    }
  }
  const localizeWrite = <T,>(result: PixelLibraryWriteResult<T>): PixelLibraryWriteResult<T> => {
    if (result.ok) {
      return result
    }
    const messages: Record<PixelLibraryWriteError, string> = {
      quota_exceeded: t(
        'pixelAvatars.libraryQuotaExceeded',
        'Browser storage is full. Export a backup before freeing space.'
      ),
      storage_unavailable: t(
        'pixelAvatars.libraryStorageUnavailable',
        'Pixel avatar storage is unavailable.'
      ),
      validation_failed: t(
        'pixelAvatars.libraryInvalidChange',
        'The library is full or the artwork could not be saved.'
      )
    }
    return { ...result, message: messages[result.error] }
  }
  const reportExportFailure = (): void => {
    toast.error(t('pixelAvatars.exportFailed', 'Could not export the pixel avatar file.'))
  }

  const adapter: PixelAvatarStudioAdapter = {
    animePresets: ANIME_GALLERY_SPRITES,
    classicPresets: CLASSIC_PIXEL_SPRITES,
    customLibrary: library,
    currentBotAvatarSource: source && source.avatarVersion === bot?.avatar ? source : null,
    isBotReadOnlyOrOffline: unavailable,
    canResetToDefault: bot ? isUploadAvatar(bot.avatar) : picker?.resetDraft !== undefined,
    onApplyPixelAvatar: async ({ pixels, gridSize, sourceKind, sourceId }) => {
      if (unavailable || (!picker && !bot)) {
        return { ok: false, errorMessage: labels.readOnlyOrOfflineNotice }
      }
      const { base64: png } = await encodePixelAvatarPng576(pixels, gridSize)
      rememberPictureTint(png, tintFromPixels(pixels))
      let avatarVersion: string | undefined
      if (picker) {
        if (bot) {
          noteBotPictureChoice(botRefKey(bot))
          avatarVersion = uploadVersion(png)
        }
        picker.onUpload(png)
      } else if (bot) {
        const { avatar } = await writeBotPicture(bot, () => uploadBotAvatar(bot, png))
        avatarVersion = avatar && isUploadAvatar(avatar) ? avatar : uploadVersion(png)
      }
      if (bot && avatarVersion) {
        reportSourceWrite(
          recordBotPixelAvatarSource(hostId, botId, {
            kind: sourceKind,
            sourceId,
            gridSize,
            avatarVersion,
            updatedAt: Date.now()
          })
        )
      }
      return { ok: true }
    },
    onResetToDefault: async () => {
      if (unavailable) {
        return { ok: false, errorMessage: labels.readOnlyOrOfflineNotice }
      }
      if (bot) {
        await writeBotPicture(bot, () => updateBot(bot, { avatar: null }))
        reportSourceWrite(clearBotPixelAvatarSource(hostId, botId))
      } else {
        picker?.resetDraft?.()
      }
      return { ok: true }
    },
    onSaveCustomAvatar: ({ id, mode, ...draft }) =>
      localizeWrite(
        mode === 'overwrite' ? overwriteCustomAvatar(id ?? '', draft) : createCustomAvatar(draft)
      ),
    onRenameCustomAvatar: (id, name) => localizeWrite(renameCustomAvatar(id, name)),
    onDeleteCustomAvatar: (id) => localizeWrite(deleteCustomAvatar(id)),
    onExportLibraryJson: (options) =>
      exportPixelAvatarLibrary(getCustomAvatarLibrary(), options?.extraDraft).catch(
        reportExportFailure
      ),
    onImportLibraryJson: async (file) => {
      const parsed = await readPixelAvatarLibraryFile(file, {
        tooLarge: t('pixelAvatars.importTooLarge', 'This JSON backup exceeds 2 MiB.'),
        invalid: labels.libraryImportFailedFallback
      })
      if (!parsed.ok) {
        return parsed
      }
      const result = localizeWrite(importCustomAvatars(parsed.value.imported))
      return result.ok
        ? {
            ok: true,
            value: {
              imported: result.value.imported.length,
              skipped: result.value.skipped + parsed.value.skipped
            }
          }
        : result
    },
    onExportSinglePng: (payload) => exportPixelAvatarPng(payload).catch(reportExportFailure),
    onConvertImageToPixels: ({ rgba, width, height, gridSize, crop, quantizeMode }) =>
      cropAndConvertImageToPixels(rgba, width, height, gridSize, crop, quantizeMode),
    onResizePixels: resizePixelMatrix
  }

  return (
    <PixelAvatarStudioDialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!open || nextOpen) {
          return
        }
        onClose()
      }}
      adapter={adapter}
      botName={bot?.name}
      labels={labels}
      locale={locale}
      presenceState={presenceState ?? ownPresence.state}
      onExitAnimationEnd={(event) => {
        ownPresence.onAnimationEnd(event)
        onExitAnimationEnd?.(event)
      }}
      sessionKey={resolvedSessionKey}
      returnFocusManagedByHost={returnFocusManagedByHost}
    />
  )
}
