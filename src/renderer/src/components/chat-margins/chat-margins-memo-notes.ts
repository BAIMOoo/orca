import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import type { ChatMarginManualNote, ChatMarginTranscriptTurn } from './chat-margins-contracts'

const MAX_FALLBACK_TURNS = 20
const MAX_FALLBACK_TURN_CHARS = 1_200

export function extractFallbackTranscript(
  messages: readonly NativeChatMessage[]
): ChatMarginTranscriptTurn[] {
  const turns: ChatMarginTranscriptTurn[] = []
  for (const message of messages) {
    if (message.role !== 'user' && message.role !== 'assistant') {
      continue
    }
    const text = message.blocks
      .flatMap((block) => (block.type === 'text' ? [block.text.trim()] : []))
      .filter((part) => part.length > 0)
      .join('\n')
      .trim()
    if (!text) {
      continue
    }
    turns.push({
      role: message.role,
      text:
        text.length > MAX_FALLBACK_TURN_CHARS ? `${text.slice(0, MAX_FALLBACK_TURN_CHARS)}…` : text
    })
  }
  if (turns.length <= MAX_FALLBACK_TURNS) {
    return turns
  }
  // Keep earliest turns (cause/origin) plus latest progress.
  return [...turns.slice(0, 4), ...turns.slice(-(MAX_FALLBACK_TURNS - 4))]
}

export function appendManualNote(
  notes: readonly ChatMarginManualNote[],
  rawText: string,
  now = Date.now()
): ChatMarginManualNote[] | null {
  const text = rawText.trim()
  if (!text) {
    return null
  }
  return [
    ...notes,
    {
      id: createNonSecureContextUuid(),
      text,
      createdAt: now,
      updatedAt: now
    }
  ]
}

export function updateManualNoteText(
  notes: readonly ChatMarginManualNote[],
  noteId: string,
  rawText: string,
  now = Date.now()
): ChatMarginManualNote[] | null {
  const text = rawText.trim()
  if (!text) {
    return null
  }
  return notes.map((note) => (note.id === noteId ? { ...note, text, updatedAt: now } : note))
}

export function mergePreClearNotes(
  currentNotes: readonly ChatMarginManualNote[],
  preClearNotes: readonly ChatMarginManualNote[],
  now = Date.now()
): ChatMarginManualNote[] {
  const existingTexts = new Set(currentNotes.map((note) => note.text.trim()))
  const appended: ChatMarginManualNote[] = []
  for (const note of preClearNotes) {
    const text = note.text.trim()
    if (!text || existingTexts.has(text)) {
      continue
    }
    existingTexts.add(text)
    appended.push({
      id: createNonSecureContextUuid(),
      text,
      createdAt: now,
      updatedAt: now
    })
  }
  return appended.length > 0 ? [...currentNotes, ...appended] : [...currentNotes]
}
