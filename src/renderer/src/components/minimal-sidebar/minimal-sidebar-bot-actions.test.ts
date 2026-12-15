// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../../shared/bot-types'
import { openBotSettingsForEntity } from './use-minimal-sidebar-bot-actions'

const openBotHomeSpy = vi.fn(() => false)
const openBotSettingsPageSpy = vi.fn()
let mockReadBots: Bot[] = []

vi.mock('@/lib/bot-catalog', () => ({
  openBotHome: () => openBotHomeSpy(),
  readBots: () => mockReadBots
}))
vi.mock('@/components/bots/bot-settings-open', () => ({
  openBotSettingsPage: (...args: unknown[]) => openBotSettingsPageSpy(...args)
}))
describe('minimal-sidebar Bot action host scope', () => {
  afterEach(() => {
    vi.clearAllMocks()
    useAppStore.setState(useAppStore.getInitialState())
  })

  it('refuses a bare-ID settings fallback when another host owns the same Bot ID', async () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Bot fixtures.
    const localBot = {
      id: 'shared-bot',
      name: 'Local Bot',
      hostId: 'local',
      folderWorkspaceId: 'home-l'
    } as unknown as Bot
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Bot fixtures.
    const remoteBot = {
      id: 'shared-bot',
      name: 'Remote Bot',
      hostId: 'runtime:mac',
      folderWorkspaceId: 'home-r'
    } as unknown as Bot
    useAppStore.setState({
      fetchFolderWorkspaces: async () => {}
    })
    mockReadBots = [localBot, remoteBot]
    openBotHomeSpy.mockReturnValue(false)

    const opened = await openBotSettingsForEntity(remoteBot)
    expect(opened).toBe(false)
    expect(openBotSettingsPageSpy).not.toHaveBeenCalled()
  })
})
