import { useContext, useSyncExternalStore } from 'react'
import { parseBotAvatar } from '../../../../../shared/bot-avatar'
import type { Bot } from '../../../../../shared/bot-types'
import { botFallback } from '../../../../../shared/bots/bot-avatar-fallback'
import { wornBotOutfit } from '../../../../../shared/bots/bot-avatar-outfit'
import { useMinimalSidebarEnabled } from '../../minimal-sidebar/minimal-sidebar-prefs-store'
import { BotAvatar, BotAvatarTile } from '../BotAvatar'
import { useBotMascotLayers } from '../bot-mascot-look'
import { resolveBotAvatarPresentation } from '../bot-pixel-avatars'
import {
  BotGroupFacePicturesContext,
  BotItemFaceFolded,
  type BotGroupFacePicture,
  type BotGroupFacePictures
} from './bot-group-face-pictures'

const FACE_CLASS = 'size-4 rounded-full text-[9px]'
const NO_UPLOAD: BotGroupFacePicture = { subscribe: () => () => {}, read: () => null }

/** The row's bot in a group's merged list, beside its status glyph: item numbers repeat across bots. */
export function BotItemRowFace({ bot }: { bot: Bot }): React.JSX.Element {
  const pictures = useContext(BotGroupFacePicturesContext)
  return (
    <span className="flex h-5 shrink-0 items-center" title={bot.name}>
      {pictures ? (
        <BotPanelFace bot={bot} pictures={pictures} />
      ) : (
        <BotAvatar bot={bot} className={FACE_CLASS} />
      )}
    </span>
  )
}

/** A face whose uploaded picture the panel asks for, so rows mounting as the list scrolls read nothing;
 *  one in a folded row asks for nothing until it shows. */
function BotPanelFace({
  bot,
  pictures
}: {
  bot: Bot
  pictures: BotGroupFacePictures
}): React.JSX.Element {
  const minimalEnabled = useMinimalSidebarEnabled()
  const parsed = parseBotAvatar(bot.avatar)
  const folded = useContext(BotItemFaceFolded)
  const handle = parsed?.kind === 'upload' ? pictures.faceOf(bot, parsed.version) : NO_UPLOAD
  const picture = folded ? (handle.folded ?? handle) : handle
  const upload = useSyncExternalStore(picture.subscribe, picture.read, picture.read)
  const presentation = resolveBotAvatarPresentation(bot.id, parsed, minimalEnabled, upload)
  const mascot = useBotMascotLayers(
    presentation.kind === 'mascot' && parsed?.kind === 'mascot' ? parsed.id : null,
    bot.avatarColor,
    wornBotOutfit(bot.avatarOutfit)
  )
  const src =
    presentation.kind === 'pixel'
      ? presentation.src
      : presentation.kind === 'mascot'
        ? (mascot?.src ?? null)
        : presentation.kind === 'upload'
          ? presentation.src
          : null
  const outfit = presentation.kind === 'mascot' ? mascot?.outfit : null
  return (
    <BotAvatarTile src={src} outfit={outfit} fallback={botFallback(bot)} className={FACE_CLASS} />
  )
}
