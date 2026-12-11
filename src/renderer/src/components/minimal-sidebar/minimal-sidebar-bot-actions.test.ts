// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as BotHostsModule from '@/lib/bot-hosts'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../../shared/bot-types'
import { createMinimalSidebarLiveBotCache } from './MinimalSidebarBotSubscriptions'
import type { MinimalSidebarBotGroup } from './minimal-sidebar-types'
import {
  openBotSettingsForEntity,
  useMinimalSidebarBotActions
} from './use-minimal-sidebar-bot-actions'

const openBotHomeSpy = vi.fn(() => false)
const openBotSettingsPageSpy = vi.fn()
const callBotRpcSpy = vi.fn<(_bot: Bot, method: string, params: unknown) => Promise<unknown>>()
const acknowledgeAgentsSpy = vi.fn()
let mockReadBots: Bot[] = []

vi.mock('@/lib/bot-catalog', () => ({
  openBotHome: () => openBotHomeSpy(),
  readBots: () => mockReadBots
}))
vi.mock('@/components/bots/bot-settings-open', () => ({
  openBotSettingsPage: (...args: unknown[]) => openBotSettingsPageSpy(...args)
}))
vi.mock('@/lib/bot-hosts', async (importOriginal) => ({
  ...(await importOriginal<typeof BotHostsModule>()),
  callBotRpc: (bot: Bot, method: string, params: unknown) => callBotRpcSpy(bot, method, params)
}))

describe('minimal-sidebar Bot action host scope', () => {
  afterEach(() => {
    vi.clearAllMocks()
    useAppStore.setState(useAppStore.getInitialState())
  })

  it('B22: cold folded Bot mark-read fetches chatTree to clear unread Topics; remote same-ID Bot settings refuses bare-ID collision fallback', async () => {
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
      fetchFolderWorkspaces: async () => {},
      acknowledgeAgents: acknowledgeAgentsSpy
    })
    mockReadBots = [localBot, remoteBot]
    openBotHomeSpy.mockReturnValue(false)

    const opened = await openBotSettingsForEntity(remoteBot)
    expect(opened).toBe(false)
    expect(openBotSettingsPageSpy).not.toHaveBeenCalled()

    // Cold folded Bot mark-read fetches bots.chatTree and marks unread Topics seen!
    const liveCache = createMinimalSidebarLiveBotCache()
    callBotRpcSpy.mockImplementation(async (_bot, method) =>
      method === 'bots.chatTree'
        ? {
            chats: [
              {
                chatId: 'topic-unread-1',
                title: 'Unread Topic',
                origin: 'side',
                live: 'idle',
                lastActiveAt: 500,
                unread: true,
                turnDone: { paneKey: 'chat:topic-unread-1', at: 500 },
                closed: false,
                running: [],
                runningTotal: 0,
                finished: [],
                finishedTotal: 0,
                failedTotal: 0
              }
            ],
            workspaceChats: {}
          }
        : {}
    )
    const { result } = renderHook(() =>
      useMinimalSidebarBotActions({
        liveCache,
        onShareBot: vi.fn(),
        promptRename: vi.fn(() => Promise.resolve(null))
      })
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal folded BotGroup fixture.
    const foldedGroup = {
      bot: { botKey: 'runtime:mac:shared-bot', bot: remoteBot, offline: false },
      homeRow: null,
      topicRows: [],
      rows: []
    } as unknown as MinimalSidebarBotGroup

    await act(async () => {
      result.current.handleMarkBotRead(foldedGroup)
    })
    await vi.waitFor(() => {
      expect(callBotRpcSpy).toHaveBeenCalledWith(remoteBot, 'bots.chats.seen', {
        sessionIds: ['topic-unread-1']
      })
    })
    expect(acknowledgeAgentsSpy).toHaveBeenCalledWith(
      ['chat:topic-unread-1'],
      undefined,
      'explicit'
    )
  })
})
