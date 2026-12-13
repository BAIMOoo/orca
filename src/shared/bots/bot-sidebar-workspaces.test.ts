import { describe, expect, it } from 'vitest'
import { botFoldLiveStatus, rollUpBotStatus } from './bot-sidebar-workspaces'

describe('bot sidebar status rollup priority (permission > failed > working/monitoring)', () => {
  it('ranks failed above working and never drops worker failures in rollUpBotStatus', () => {
    expect(rollUpBotStatus('failed', ['working'])).toBe('failed')
    expect(rollUpBotStatus('inactive', ['failed'])).toBe('failed')
    expect(rollUpBotStatus('working', ['failed'])).toBe('failed')
    expect(rollUpBotStatus('failed', ['permission'])).toBe('permission')
    expect(rollUpBotStatus('permission', ['failed'])).toBe('permission')
    expect(rollUpBotStatus('inactive', ['working'])).toBe('working')
    expect(rollUpBotStatus('monitoring', ['working'])).toBe('working')
    expect(rollUpBotStatus('inactive', ['monitoring'])).toBe('monitoring')
    expect(rollUpBotStatus('done', ['inactive'])).toBe('done')
  })

  it('ranks permission > failed > working in botFoldLiveStatus', () => {
    expect(botFoldLiveStatus({ permission: 0, working: 1, failed: 1 })).toBe('failed')
    expect(botFoldLiveStatus({ permission: 1, working: 1, failed: 1 })).toBe('permission')
    expect(botFoldLiveStatus({ permission: 0, working: 1, failed: 0 })).toBe('working')
    expect(botFoldLiveStatus({ permission: 0, working: 0, failed: 0 })).toBeNull()
  })
})
