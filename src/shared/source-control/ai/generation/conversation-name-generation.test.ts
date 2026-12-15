import { expect, it } from 'vitest'
import {
  conversationNameSeed,
  sanitizeGeneratedConversationName
} from './conversation-name-generation'

it('fits the seed ellipsis within 48 UTF-16 units without splitting a surrogate pair', () => {
  const prefix = `${'修'.repeat(44)}ERR`
  const exact = `${prefix}7`
  const seed = conversationNameSeed(`${prefix}🚀修复 ERR7`)

  expect(conversationNameSeed(exact)).toBe(exact)
  expect(seed).toBe(`${prefix}…`)
  expect(seed).toHaveLength(48)
  expect(conversationNameSeed(`${'修'.repeat(46)}🚀复`)).toBe(`${'修'.repeat(46)}…`)
  expect(sanitizeGeneratedConversationName(`${prefix}🚀修复 ERR7`)).toBe(prefix)
})
