import { describe, expect, it } from 'vitest'
import {
  ANTIGRAVITY_NAMING_DENIAL_REASONS,
  applyManualConversationNameOutcomes,
  isSafeManualConversationNameReason,
  readManualConversationNameOutcome,
  type ManualConversationNameOutcome
} from './manual-conversation-name-outcome'

describe('manual-conversation-name-outcome wire validation', () => {
  it('accepts valid outcomes with allowlisted reasons and enforces monotonic seq and bounded retention', () => {
    const map = new Map<string, ManualConversationNameOutcome>()
    expect(
      applyManualConversationNameOutcomes(map, {
        'sess-1': {
          seq: 2,
          kind: 'skipped',
          reason: 'admission-denied:file-gateway-configured',
          at: 1_000
        }
      })
    ).toEqual(['sess-1'])
    expect(map.get('sess-1')).toEqual({
      seq: 2,
      kind: 'skipped',
      reason: 'admission-denied:file-gateway-configured',
      at: 1_000
    })

    // Older seq is ignored.
    expect(
      applyManualConversationNameOutcomes(map, {
        'sess-1': { seq: 1, kind: 'updated', at: 900 }
      })
    ).toEqual([])
    expect(map.get('sess-1')?.seq).toBe(2)

    // Identical outcome produces no change notification.
    expect(
      applyManualConversationNameOutcomes(map, {
        'sess-1': {
          seq: 2,
          kind: 'skipped',
          reason: 'admission-denied:file-gateway-configured',
          at: 1_000
        }
      })
    ).toEqual([])

    // Newer seq updates cleanly.
    expect(
      applyManualConversationNameOutcomes(map, {
        'sess-1': { seq: 3, kind: 'updated', at: 1_100 }
      })
    ).toEqual(['sess-1'])
    expect(map.get('sess-1')).toEqual({ seq: 3, kind: 'updated', at: 1_100 })

    // Bounded to 256 entries.
    const bulk: Record<string, ManualConversationNameOutcome> = {}
    for (let i = 0; i < 270; i += 1) {
      bulk[`bulk-${i}`] = { seq: i + 1, kind: 'unchanged', reason: 'same-title', at: 2_000 + i }
    }
    applyManualConversationNameOutcomes(map, bulk)
    expect(map.size).toBe(256)
    expect(map.has('sess-1')).toBe(false)
  })

  it('rejects arbitrary non-allowlisted strings in reason to prevent prompt/path/credential leakage', () => {
    for (const denial of ANTIGRAVITY_NAMING_DENIAL_REASONS) {
      expect(isSafeManualConversationNameReason(`admission-denied:${denial}`)).toBe(true)
    }
    const unsafeSentinels = [
      'C:\\Users\\Alice\\.gemini\\token',
      'https://gateway.secret.internal/api',
      '查看当前待办事项',
      'SECRET_PROMPT_TEXT',
      'admission-denied:custom-unlisted',
      ''
    ]
    for (const unsafe of unsafeSentinels) {
      expect(isSafeManualConversationNameReason(unsafe)).toBe(false)
      expect(
        readManualConversationNameOutcome({ seq: 1, kind: 'skipped', reason: unsafe, at: 1_000 })
      ).toBeNull()
    }
    expect(readManualConversationNameOutcome({ seq: 0, kind: 'updated', at: 1_000 })).toBeNull()
    expect(readManualConversationNameOutcome({ seq: 1, kind: 'unknown', at: 1_000 })).toBeNull()
    expect(
      readManualConversationNameOutcome({ seq: 1, kind: 'updated', at: Number.NaN })
    ).toBeNull()
  })
})
