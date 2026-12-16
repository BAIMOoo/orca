import { expect, it } from 'vitest'
import { agentSessionRecordFixture } from '../testing/agent-session-record-test-fixture'
import {
  createStructuredChatNamingPolicy,
  generateStructuredChatName
} from './structured-chat-naming-policy'

it('spends one association delay and one seed credential for a fresh context', async () => {
  const policy = createStructuredChatNamingPolicy()
  const record = agentSessionRecordFixture({ sessionId: 'chat' })
  const owner = {}
  const attempt = policy.observe(record, 'first', owner)!
  const delays: number[] = []
  const wait = async (delay: number) => {
    delays.push(delay)
  }
  const unready = async () => ({ kind: 'unready' as const })
  const current = () => !attempt.finished
  expect(await policy.read(attempt, unready, current, wait)).toBeNull()
  expect(await policy.read(attempt, unready, current, wait)).toBeNull()
  expect(delays).toEqual([100])
  expect(policy.observe(record, 'first', owner)).toBeNull()
  expect(policy.observe(record, 'next', owner)).toBe(attempt)
  expect(
    await policy.read(
      attempt,
      async () => ({
        kind: 'prompt',
        prompt: 'Fix the build',
        inputKey: 'next-text'
      }),
      current,
      wait
    )
  ).toBe('Fix the build')

  const seeded = { ...record, conversationName: 'Fix the build' }
  const seed = policy.seed(attempt, seeded)!
  expect(policy.holds(seed, seeded)).toBe(true)
  expect(policy.holds(seed, { ...seeded, conversationNameSource: 'user' })).toBe(false)
  expect(policy.holds(seed, { ...seeded, sessionId: 'different' })).toBe(false)
  expect(policy.observe(record, 'third', owner)).toBeNull()
  expect(policy.observe(record, 'third', {})).toBeNull()
  expect(policy.holds(seed, seeded)).toBe(false)
})

it('limits retries to two for a confirmed timeout in an automatic run', async () => {
  const record = agentSessionRecordFixture({ sessionId: 'chat' })
  const attempts = async (automatic: boolean, errorCode?: string, cancel = false) => {
    const waits: number[] = []
    let runs = 0
    await generateStructuredChatName(
      record,
      'Fix the build',
      automatic,
      () => !cancel || runs === 0,
      {
        generate: async () => {
          runs += 1
          return errorCode ? { error: 'Failed', errorCode } : null
        },
        wait: async (delay) => {
          waits.push(delay)
        },
        warn: () => {},
        fail: () => {}
      }
    )
    return { runs, waits }
  }
  expect(await attempts(true, 'timedOut')).toEqual({ runs: 3, waits: [2000, 4000] })
  expect(await attempts(false, 'timedOut')).toEqual({ runs: 1, waits: [] })
  expect(await attempts(true, 'timedOut', true)).toEqual({ runs: 1, waits: [] })
  expect(await attempts(true, 'agentNotRun')).toEqual({ runs: 1, waits: [] })
  expect(await attempts(true)).toEqual({ runs: 1, waits: [] })
})
