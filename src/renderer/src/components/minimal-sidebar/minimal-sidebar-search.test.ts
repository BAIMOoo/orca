import { expect, it } from 'vitest'
import { formatCompactRelativeTime } from './minimal-sidebar-search'

it('formats compact relative times across unit and digit boundaries', () => {
  const minute = 60_000
  const hour = 60 * minute
  const day = 24 * hour
  const now = 1000 * day

  expect(formatCompactRelativeTime(0, now)).toBe('')
  expect(formatCompactRelativeTime(Number.NaN, now)).toBe('')
  expect(formatCompactRelativeTime(now + minute, now)).toBe('0m')
  expect(formatCompactRelativeTime(now - 7 * minute, now)).toBe('7m')
  expect(formatCompactRelativeTime(now - 31 * minute, now)).toBe('31m')
  expect(formatCompactRelativeTime(now - 59 * minute, now)).toBe('59m')
  expect(formatCompactRelativeTime(now - hour, now)).toBe('1h')
  expect(formatCompactRelativeTime(now - 21 * hour, now)).toBe('21h')
  expect(formatCompactRelativeTime(now - 23 * hour - 29 * minute, now)).toBe('23h')
  expect(formatCompactRelativeTime(now - 23 * hour - 30 * minute, now)).toBe('1d')
  expect(formatCompactRelativeTime(now - 99 * day, now)).toBe('99d')
  expect(formatCompactRelativeTime(now - 999 * day, now)).toBe('999d')
})
