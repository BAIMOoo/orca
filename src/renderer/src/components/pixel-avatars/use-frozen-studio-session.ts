import { useState } from 'react'
import type { Bot } from '../../../../shared/bot-types'

export type StudioPickerAdapter = {
  onUpload: (png: string) => void
  resetDraft?: () => void
}

type FrozenSessionState = {
  readonly open: boolean
  readonly epoch: number
  readonly botKey: string
  readonly lastBot: Bot | undefined
  readonly lastPicker: StudioPickerAdapter | undefined
  readonly hasPicker: boolean
  readonly hasPickerReset: boolean
}

function resolveBotKey(bot: Bot | undefined): string {
  return bot ? `${bot.hostId}:${bot.id}` : ''
}

/**
 * Freezes the last valid bot/picker context during exit transitions and bumps a session epoch
 * on every logical reopen or bot switch so stale drafts/tabs never leak into a new session.
 */
export function useFrozenStudioSession(params: {
  readonly open: boolean
  readonly present: boolean
  readonly bot: Bot | undefined
  readonly picker: StudioPickerAdapter | undefined
}) {
  const { open, present, bot, picker } = params
  const incomingBotKey = resolveBotKey(bot)
  const hasPicker = Boolean(picker)
  const hasPickerReset = Boolean(picker?.resetDraft)

  const [session, setSession] = useState<FrozenSessionState>(() => ({
    open,
    epoch: open ? 1 : 0,
    botKey: open ? incomingBotKey : '',
    lastBot: open ? bot : undefined,
    lastPicker: open ? picker : undefined,
    hasPicker: open && hasPicker,
    hasPickerReset: open && hasPickerReset
  }))

  if (!session.open && open) {
    setSession({
      open: true,
      epoch: session.epoch + 1,
      botKey: incomingBotKey,
      lastBot: bot,
      lastPicker: picker,
      hasPicker,
      hasPickerReset
    })
  } else if (session.open && !open) {
    setSession({ ...session, open: false })
  } else if (open && incomingBotKey !== session.botKey) {
    setSession({
      open: true,
      epoch: session.epoch + 1,
      botKey: incomingBotKey,
      lastBot: bot,
      lastPicker: picker,
      hasPicker,
      hasPickerReset
    })
  } else if (
    open &&
    (bot !== session.lastBot ||
      hasPicker !== session.hasPicker ||
      hasPickerReset !== session.hasPickerReset)
  ) {
    setSession({
      ...session,
      lastBot: bot,
      lastPicker: picker,
      hasPicker,
      hasPickerReset
    })
  } else if (
    !open &&
    !present &&
    (session.lastBot !== undefined || session.lastPicker !== undefined)
  ) {
    setSession({
      ...session,
      lastBot: undefined,
      lastPicker: undefined,
      hasPicker: false,
      hasPickerReset: false
    })
  }

  return {
    effectiveBot: open ? bot : session.lastBot,
    effectivePicker: open ? picker : (picker ?? session.lastPicker),
    sessionKey: `${session.epoch}:${session.botKey}`
  }
}
