import { expect, it } from 'vitest'
import {
  readStructuredChatNamingTelemetry,
  recordStructuredChatNamingStage,
  resetStructuredChatNamingTelemetryForTests
} from './structured-chat-naming-telemetry'

it('exposes only fixed anonymous integer counters in an immutable snapshot', () => {
  resetStructuredChatNamingTelemetryForTests()
  try {
    recordStructuredChatNamingStage('antigravity', 'seedWritten')
    recordStructuredChatNamingStage('codex', 'casApplied')
    recordStructuredChatNamingStage('arbitrary provider or model text', 'providerIgnored')
    const untrusted = {
      toString: () => {
        throw new Error('Telemetry must never coerce payloads')
      }
    }
    expect(() => {
      Reflect.apply(recordStructuredChatNamingStage, undefined, [untrusted, untrusted])
      Reflect.apply(recordStructuredChatNamingStage, undefined, ['codex', '__proto__'])
      Reflect.apply(recordStructuredChatNamingStage, undefined, ['codex', 'arbitrary title text'])
    }).not.toThrow()

    const before = readStructuredChatNamingTelemetry()
    expect(Object.keys(before)).toEqual(['antigravity', 'codex', 'other'])
    const nonzero = Object.values(before).map((channel) =>
      Object.entries(channel).filter(([, count]) => count !== 0)
    )
    expect(nonzero).toEqual([[['seedWritten', 1]], [['casApplied', 1]], [['providerIgnored', 1]]])
    expect(Object.values(before).flatMap(Object.values).every(Number.isSafeInteger)).toBe(true)
    expect(Object.isFrozen(before) && Object.values(before).every(Object.isFrozen)).toBe(true)

    recordStructuredChatNamingStage('antigravity', 'seedWritten')
    expect(before.antigravity.seedWritten).toBe(1)
    expect(readStructuredChatNamingTelemetry().antigravity.seedWritten).toBe(2)
  } finally {
    resetStructuredChatNamingTelemetryForTests()
  }
})
