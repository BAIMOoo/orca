import { expect, it, vi } from 'vitest'
import {
  createCanvasQuickPeekLoader,
  canvasHighContextPercent,
  type CanvasQuickPeekInput
} from './global-canvas-quick-peek-loader'

const bindings = vi.hoisted(() => ({
  call: vi.fn(),
  terminalRead: vi.fn()
}))

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: bindings.call
}))

vi.mock('@/components/native-chat/session/terminal/read/native-chat-session-transport', () => ({
  getNativeChatSessionTransport: () => ({ readSession: bindings.terminalRead })
}))

const structured: CanvasQuickPeekInput = {
  rowKey: 'peek-card',
  executionHostId: 'local',
  source: { kind: 'structured', sessionId: 'peek-session' },
  fallbackSummary: 'Existing sidebar preview'
}

it('deduplicates tail reads, discards a cancelled subscriber and keeps only main-thread messages', async () => {
  const answer = Promise.withResolvers<unknown>()
  bindings.call.mockReturnValue(answer.promise)
  const loaded = createCanvasQuickPeekLoader()
  const abort = new AbortController()
  const cancelled = loaded.load(structured, abort.signal)
  const current = loaded.load(structured)
  abort.abort()
  const message = (sequence: number, role: string, text: string) => ({
    itemId: `item-${sequence}`,
    sequence,
    observedAt: 100 + sequence,
    body: { kind: 'message', role, blocks: [{ type: 'text', text }] }
  })
  answer.resolve({
    ok: true,
    page: {
      sessionId: 'peek-session',
      epoch: 'epoch',
      items: [
        message(1, 'user', 'old input'),
        message(2, 'assistant', 'recent answer'),
        { ...message(3, 'assistant', 'worker answer'), agentId: 'worker-1' },
        message(4, 'user', 'recent input'),
        message(5, 'reasoning', 'private reasoning'),
        { itemId: 'tool', sequence: 6, body: { kind: 'tool-call' } },
        message(7, 'assistant', 'latest answer')
      ]
    }
  })
  await expect(cancelled).resolves.toBeNull()
  await expect(current).resolves.toMatchObject({
    loading: false,
    messages: [
      { id: 'item-2', role: 'assistant', text: 'recent answer' },
      { id: 'item-4', role: 'user', text: 'recent input' },
      { id: 'item-7', role: 'assistant', text: 'latest answer' }
    ],
    contextUsagePercent: null,
    sessionBrief: null
  })
  expect(bindings.call.mock.calls.map(([, method, args]) => [method, args])).toEqual([
    ['agentSession.history', { sessionId: 'peek-session', direction: 'tail', limit: 32 }]
  ])
})

it('falls back to the summary for an unreadable terminal and suppresses low or unknown usage', async () => {
  bindings.terminalRead.mockResolvedValue({ error: 'not found' })
  const result = await createCanvasQuickPeekLoader().load({
    ...structured,
    source: { kind: 'terminal', agent: 'codex', sessionId: 'terminal-session' }
  })
  expect(result).toMatchObject({
    loading: false,
    fallbackSummary: 'Existing sidebar preview',
    messages: [],
    contextUsagePercent: null
  })
  expect([undefined, null, 42, 74, 75, 92].map(canvasHighContextPercent)).toEqual([
    null,
    null,
    null,
    null,
    75,
    92
  ])
})

it('B1_undefined_clearedInSession shows the cached brief for a session without a clear', async () => {
  const brief = {
    text: 'Already generated',
    generatedAt: 123,
    agentId: 'codex',
    model: null,
    sourceMessageCount: 2
  }
  const localMemo = { executionHostId: 'local', sessionId: 'peek-session', brief }
  const remoteMemo = { ...localMemo, executionHostId: 'runtime:paired', brief: null }
  const getMemo = vi.fn().mockResolvedValueOnce({ memo: localMemo, preClearMemo: null })
  getMemo.mockResolvedValueOnce({ memo: localMemo, preClearMemo: null, clearedInSession: true })
  getMemo.mockResolvedValueOnce({ memo: remoteMemo, preClearMemo: null })
  const generateBrief = vi.fn()
  vi.stubGlobal('window', {
    api: {
      chatMargins: {
        getMemo,
        generateBrief
      }
    }
  })
  bindings.call.mockResolvedValue({
    ok: true,
    page: { sessionId: 'peek-session', epoch: 'epoch', items: [] }
  })
  try {
    const loader = createCanvasQuickPeekLoader()
    await expect(loader.load(structured)).resolves.toMatchObject({
      sessionBrief: { text: 'Already generated', updatedAt: 123 }
    })
    await expect(loader.load(structured)).resolves.toMatchObject({ sessionBrief: null })
    await expect(
      loader.load({ ...structured, executionHostId: 'runtime:paired' })
    ).resolves.toMatchObject({ sessionBrief: null })
    expect(generateBrief).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
  }
})
