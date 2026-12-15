import { expect, it } from 'vitest'
import {
  buildAgentSessionContinuationPrompt,
  readAgentSessionContinuationSourceTitle
} from './agent-session-continuation'

it('discards old and new continuation boilerplate seeds while preserving a real source title', () => {
  const readSourceTitle = (sourceTitle: string) =>
    readAgentSessionContinuationSourceTitle(
      buildAgentSessionContinuationPrompt(
        { sourceAgent: 'codex', capturedText: 'Investigate timeouts', sourceTitle },
        'focused',
        true
      )!
    )

  expect(readSourceTitle('Continue work from the prior Orca session using …')).toBeNull()
  expect(readSourceTitle('Continue work from the prior Orca session using…')).toBeNull()
  expect(readSourceTitle('Continue work from the prior Orca session…')).toBeNull()
  expect(readSourceTitle('The saved chat history below provides context…')).toBeNull()
  expect(readSourceTitle('Investigate timeouts')).toBe('Investigate timeouts')
})
