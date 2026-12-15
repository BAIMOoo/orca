import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import type {
  ChatMarginBriefModelOption,
  ChatMarginBriefState,
  ChatMarginManualNote,
  ChatMarginMemoRecord,
  ChatMarginTranscriptTurn
} from './chat-margins-contracts'
import type { ChatMarginsCopy } from './chat-margins-i18n'

export type ChatMarginMemoHydrationStatus = 'loading' | 'ready' | 'error'

export type UseChatMarginMemoArgs = {
  executionHostId: string
  sessionId: string
  clearedFromSessionId: string | null
  clearCount?: number
  messages: readonly NativeChatMessage[]
  preferredModelId: string | null
  isVisible: boolean
  copy: ChatMarginsCopy
}

export type UseChatMarginMemoResult = {
  brief: ChatMarginBriefState | null
  notes: ChatMarginManualNote[]
  preClearMemo: ChatMarginMemoRecord | null
  preClearCarried: boolean
  carrying: boolean
  loading: boolean
  hydrationStatus: ChatMarginMemoHydrationStatus
  generating: boolean
  errorMessage: string | null
  noteErrorMessage: string | null
  loadErrorMessage: string | null
  models: ChatMarginBriefModelOption[]
  loadModels: (options?: { force?: boolean }) => Promise<ChatMarginBriefModelOption[]>
  retryLoad: () => void
  addNote: (text: string) => Promise<boolean>
  updateNote: (noteId: string, text: string) => Promise<boolean>
  deleteNote: (noteId: string) => Promise<boolean>
  carryOverPreClearNotes: () => Promise<boolean>
  triggerGenerateBrief: (overrideModel?: ChatMarginBriefModelOption | null) => void
}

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

export type PendingMemoNoteOp =
  | { opId: number; kind: 'add'; note: ChatMarginManualNote }
  | { opId: number; kind: 'update'; noteId: string; text: string; updatedAt: number }
  | { opId: number; kind: 'delete'; noteId: string }
  | { opId: number; kind: 'carry'; notes: ChatMarginManualNote[] }

export function createManualNote(rawText: string, now = Date.now()): ChatMarginManualNote | null {
  const text = rawText.trim()
  if (!text) {
    return null
  }
  return {
    id: createNonSecureContextUuid(),
    text,
    createdAt: now,
    updatedAt: now
  }
}

export function appendManualNote(
  notes: readonly ChatMarginManualNote[],
  rawText: string,
  now = Date.now()
): ChatMarginManualNote[] | null {
  const created = createManualNote(rawText, now)
  return created ? [...notes, created] : null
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

export function computeCarryOverNotes(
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
  return appended
}

export function mergePreClearNotes(
  currentNotes: readonly ChatMarginManualNote[],
  preClearNotes: readonly ChatMarginManualNote[],
  now = Date.now()
): ChatMarginManualNote[] {
  const appended = computeCarryOverNotes(currentNotes, preClearNotes, now)
  return appended.length > 0 ? [...currentNotes, ...appended] : [...currentNotes]
}

export function applyPendingNoteOps(
  baseNotes: readonly ChatMarginManualNote[],
  ops: readonly PendingMemoNoteOp[]
): ChatMarginManualNote[] {
  let next = [...baseNotes]
  for (const op of ops) {
    switch (op.kind) {
      case 'add':
        if (!next.some((note) => note.id === op.note.id)) {
          next = [...next, op.note]
        }
        break
      case 'update':
        next = next.map((note) =>
          note.id === op.noteId ? { ...note, text: op.text, updatedAt: op.updatedAt } : note
        )
        break
      case 'delete':
        next = next.filter((note) => note.id !== op.noteId)
        break
      case 'carry': {
        const existingIds = new Set(next.map((note) => note.id))
        const existingTexts = new Set(next.map((note) => note.text.trim()))
        const toAppend = op.notes.filter(
          (note) => !existingIds.has(note.id) && !existingTexts.has(note.text.trim())
        )
        if (toAppend.length > 0) {
          next = [...next, ...toAppend]
        }
        break
      }
    }
  }
  return next
}

/** Merge two note lists by ID (keeping latest updatedAt per ID and deterministic createdAt order). */
export function mergeNoteListsById(
  primary: readonly ChatMarginManualNote[],
  extras: readonly ChatMarginManualNote[]
): ChatMarginManualNote[] {
  const byId = new Map<string, ChatMarginManualNote>()
  for (const note of primary) {
    byId.set(note.id, note)
  }
  for (const note of extras) {
    const existing = byId.get(note.id)
    if (!existing || note.updatedAt > existing.updatedAt) {
      byId.set(note.id, note)
    }
  }
  return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
}

export function sameNoteList(
  a: readonly ChatMarginManualNote[],
  b: readonly ChatMarginManualNote[]
): boolean {
  if (a.length !== b.length) {
    return false
  }
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index]
    const right = b[index]
    if (
      !left ||
      !right ||
      left.id !== right.id ||
      left.text !== right.text ||
      left.updatedAt !== right.updatedAt
    ) {
      return false
    }
  }
  return true
}

export type QueuedNoteWrite = {
  op: PendingMemoNoteOp | null
  reconcileNotes?: ChatMarginManualNote[]
  carried: boolean
  resolve: (ok: boolean) => void
}

export type MemoSessionSlice = {
  storageKey: string
  segmentKey: string
  hydration: ChatMarginMemoHydrationStatus
  brief: ChatMarginBriefState | null
  notes: ChatMarginManualNote[]
  preClearMemo: ChatMarginMemoRecord | null
  preClearCarried: boolean
  carrying: boolean
  generating: boolean
  briefError: string | null
  noteError: string | null
  loadError: string | null
}

export function memoSegmentKey(storageKey: string, clearCount: number): string {
  return `${storageKey}#${Math.max(0, Math.floor(clearCount))}`
}

export function createMemoSlice(
  storageKey: string,
  segmentKey: string,
  overrides?: Partial<MemoSessionSlice>
): MemoSessionSlice {
  return {
    storageKey,
    segmentKey,
    hydration: 'loading',
    brief: null,
    notes: [],
    preClearMemo: null,
    preClearCarried: false,
    carrying: false,
    generating: false,
    briefError: null,
    noteError: null,
    loadError: null,
    ...overrides
  }
}
