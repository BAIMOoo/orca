import { describe, expect, it } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'

import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

import type { ProjectHostSetup } from '../../../../shared/project/project-types'
import type { Repo } from '../../../../shared/repository/repo-types'

import {
  buildBotViewGroups,
  resolveMinimalSidebarSubscribedBotKeys
} from './minimal-sidebar-bot-groups'
import { resolveBotProjectBindings } from './minimal-sidebar-bot-project-bindings'
import {
  resolveMinimalSidebarForceSubscribedBotKeys,
  resolveMinimalSidebarExpandedBotKeys,
  resolveMinimalSidebarItemSubscribedBotKeys,
  resolveMinimalSidebarSubscriptionBots
} from './minimal-sidebar-bot-subscriptions-plan'

import { buildMinimalSidebarRepoIndex } from './minimal-sidebar-devices'

import { buildProjectCatalog, repoProjectKey } from './minimal-sidebar-project-catalog'

import type { MinimalSidebarBotSummary, MinimalSidebarFolds } from './minimal-sidebar-types'

const EMPTY_FOLDS: MinimalSidebarFolds = {
  archive: false,
  settledBotChats: false,
  inactiveBots: false,
  openBotKeys: {},
  hasExplicitBotFolds: false,
  collapsedProjectKeys: {}
}
function makeRepo(id: string, name: string, path: string, hostId: ExecutionHostId = 'local'): Repo {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Repo fixture.
  return {
    id,
    displayName: name,
    path,
    executionHostId: hostId === 'local' ? undefined : hostId,
    addedAt: 100
  } as unknown as Repo
}

function makeBot(id: string, hostId: ExecutionHostId = 'local', extra: Partial<Bot> = {}): Bot {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Bot fixture.
  return {
    id,
    name: `Bot ${id}`,
    hostId,
    folderWorkspaceId: `home-${id}`,
    agent: 'claude',
    createdAt: 100,
    ...extra
  } as unknown as Bot
}

function makeBotSummary(
  bot: Bot,
  extra: Partial<MinimalSidebarBotSummary> = {}
): MinimalSidebarBotSummary {
  return {
    botKey: botRefKey(bot),
    bot,
    name: bot.name,
    hostId: bot.hostId,
    hostLabel: bot.hostId === 'local' ? 'Local' : bot.hostId,
    offline: false,
    paused: Boolean(bot.paused),
    lastActivityAt: 100,
    sidebarIndex: 0,
    listedNeedsOwner: 0,
    fallbackStatus: 'idle',
    homeStatus: 'idle',
    fallbackUnread: false,
    active: false,
    ...extra
  }
}

function makePlanSummary(
  id: string,
  hostId: ExecutionHostId,
  listedNeedsOwner: number,
  overrides: Partial<MinimalSidebarBotSummary> & { readonly botPaused?: boolean } = {}
): MinimalSidebarBotSummary {
  const paused = overrides.paused ?? overrides.botPaused ?? false
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal bot fixture for RPC-storm invariant test.
  const bot = { id, name: id, hostId, folderWorkspaceId: `fw-${id}`, paused } as unknown as Bot
  return {
    botKey: botRefKey(bot),
    bot,
    name: id,
    hostId,
    hostLabel: hostId,
    offline: overrides.offline ?? false,
    paused,
    sidebarIndex: overrides.sidebarIndex ?? 0,
    listedNeedsOwner,
    fallbackStatus: 'idle',
    homeStatus: 'idle',
    fallbackUnread: false,
    active: false,
    ...overrides
  }
}

describe('minimal-sidebar Bot subscriptions and archive scope', () => {
  it('B8: cold-starting into paired-machine single-device Sessions subscribes local Bot managing a paired project', () => {
    const remoteRepo = makeRepo('repo-mac', 'Mac App', '/mac/app', 'runtime:mac')
    const repoIndex = buildMinimalSidebarRepoIndex([remoteRepo])
    const { projects, projectInfoByWorktreeIdentity } = buildProjectCatalog({
      repos: [remoteRepo],
      folders: [],
      projectGroups: [],
      worktrees: [],
      activeWorktreeIdentities: new Set(),
      repoIndex,
      hostLabels: new Map([['runtime:mac', 'Mac']]),
      localDeviceLabel: 'Local'
    })
    const localBot = makeBot('bot-local', 'local', { projectId: 'proj-cross' })
    const localBotSummary = makeBotSummary(localBot)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal ProjectHostSetup fixture.
    const setup = {
      id: 'setup-1',
      projectId: 'proj-cross',
      hostId: 'runtime:mac',
      repoId: 'repo-mac',
      path: '/mac/app',
      displayName: 'Mac App'
    } as unknown as ProjectHostSetup

    const binding = resolveBotProjectBindings({
      bot: localBotSummary,
      workerWorktrees: [],
      catalog: projects,
      projectInfoByWorktreeIdentity,
      storeProjects: [],
      projectHostSetups: [setup],
      repoIndex
    })
    expect(binding.allBoundProjectKeys).toEqual([repoProjectKey('runtime:mac', 'repo-mac')])

    const boundMap = new Map([[localBotSummary.botKey, binding.allBoundProjectKeys]])
    const subscriptionBots = resolveMinimalSidebarSubscriptionBots({
      allBots: [localBotSummary],
      botsInDeviceScope: [],
      activeDevice: 'runtime:mac',
      view: 'status',
      fuseProjectBots: true,
      catalog: projects,
      boundProjectKeysByBotKey: boundMap
    })
    expect(subscriptionBots.map((b) => b.botKey)).toEqual([localBotSummary.botKey])

    const forcePlan = resolveMinimalSidebarForceSubscribedBotKeys({
      view: 'status',
      fuseProjectBots: true,
      settledBotChatsOpen: false,
      hasSearchQuery: false,
      botsInDeviceScope: [],
      subscriptionBots,
      boundProjectKeysByBotKey: boundMap
    })
    const subscribed = resolveMinimalSidebarSubscribedBotKeys({
      botsInDeviceScope: subscriptionBots,
      inactiveBotKeys: new Set(),
      inactiveDrawerOpen: false,
      folds: EMPTY_FOLDS,
      defaultOpenBotKey: null,
      forceSubscribedBotKeys: forcePlan.keys,
      allowPausedForceSubscribe: forcePlan.allowPaused
    })
    expect(subscribed.has(localBotSummary.botKey)).toBe(true)
  })

  it('B18: global Settled chats drawer includes >20th online Bot and paused Bots, plus renders persisted settled Topic metadata', () => {
    const bots = [
      ...Array.from({ length: 21 }, (_, idx) =>
        makeBotSummary(makeBot(`b-${idx}`, 'local'), { sidebarIndex: idx })
      ),
      makeBotSummary(makeBot('b-paused', 'local', { paused: true }), {
        paused: true,
        sidebarIndex: 21
      })
    ]
    const basePlan = {
      botsInDeviceScope: bots,
      inactiveBotKeys: new Set<string>(),
      inactiveDrawerOpen: false,
      folds: EMPTY_FOLDS,
      defaultOpenBotKey: null
    }
    const userExpanded = resolveMinimalSidebarSubscribedBotKeys(basePlan)
    const forcePlan = resolveMinimalSidebarForceSubscribedBotKeys({
      view: 'bots',
      fuseProjectBots: true,
      settledBotChatsOpen: true,
      hasSearchQuery: false,
      botsInDeviceScope: bots,
      subscriptionBots: bots,
      boundProjectKeysByBotKey: new Map()
    })
    const subscribed = resolveMinimalSidebarSubscribedBotKeys({
      ...basePlan,
      forceSubscribedBotKeys: forcePlan.keys,
      allowPausedForceSubscribe: forcePlan.allowPaused
    })
    expect(subscribed.has(bots[20]!.botKey)).toBe(true)
    expect(subscribed.has(bots[21]!.botKey)).toBe(true)

    const pausedBot = bots[21]!
    const bot21 = bots[20]!
    const view = buildBotViewGroups(bots, [], {
      activeDevice: 'all',
      query: 'release audit',
      now: 10_000,
      persistedSettledBotChats: {
        [`chat:${bot21.botKey}:t-21`]: {
          chatId: 't-21',
          botKey: bot21.botKey,
          botId: bot21.bot.id,
          botName: bot21.name,
          hostId: 'local',
          title: 'Release audit 21',
          settledAt: 9_000
        },
        [`chat:${pausedBot.botKey}:t-paused`]: {
          chatId: 't-paused',
          botKey: pausedBot.botKey,
          botId: pausedBot.bot.id,
          botName: pausedBot.name,
          hostId: 'local',
          title: 'Release audit paused',
          settledAt: 8_000
        }
      }
    })
    expect(
      resolveMinimalSidebarExpandedBotKeys({
        subscribedBotKeys: userExpanded,
        groups: view.groups,
        view: 'bots',
        query: ''
      }).has(bot21.botKey)
    ).toBe(false)
    expect(view.settledTopicChats.map((r) => r.title)).toEqual([
      'Release audit 21',
      'Release audit paused'
    ])
  })

  it('prioritizes listedNeedsOwner > 0 within the 20-bot cap (#5)', () => {
    const bots = Array.from({ length: 24 }, (_, index) =>
      makePlanSummary(`bot-${index}`, 'local', index === 22 ? 3 : 0, { sidebarIndex: index })
    )
    const itemKeys = resolveMinimalSidebarItemSubscribedBotKeys(bots)
    expect(itemKeys.size).toBe(20)
    // Bot #22 with listedNeedsOwner > 0 is prioritized inside the 20-bot cap, evicting bot #19.
    expect(itemKeys.has(bots[22]!.botKey)).toBe(true)
    expect(itemKeys.has(bots[0]!.botKey)).toBe(true)
    expect(itemKeys.has(bots[19]!.botKey)).toBe(false)

    // Even if an inactive bot was previously expanded in prefs, collapsing the Inactive Bots drawer excludes it from chatTree.
    const inactiveKey = bots[2]!.botKey
    const activeKey = bots[0]!.botKey
    const collapsedKeys = resolveMinimalSidebarSubscribedBotKeys({
      botsInDeviceScope: bots.slice(0, 4),
      inactiveBotKeys: new Set([inactiveKey]),
      inactiveDrawerOpen: false,
      folds: {
        archive: false,
        settledBotChats: false,
        inactiveBots: false,
        openBotKeys: { [activeKey]: true, [inactiveKey]: true },
        hasExplicitBotFolds: true,
        collapsedProjectKeys: {}
      },
      defaultOpenBotKey: activeKey
    })
    expect(collapsedKeys.has(activeKey)).toBe(true)
    expect(collapsedKeys.has(inactiveKey)).toBe(false)

    const openedKeys = resolveMinimalSidebarSubscribedBotKeys({
      botsInDeviceScope: bots.slice(0, 4),
      inactiveBotKeys: new Set([inactiveKey]),
      inactiveDrawerOpen: true,
      folds: {
        archive: false,
        settledBotChats: false,
        inactiveBots: true,
        openBotKeys: { [activeKey]: true, [inactiveKey]: true },
        hasExplicitBotFolds: true,
        collapsedProjectKeys: {}
      },
      defaultOpenBotKey: activeKey
    })
    expect(openedKeys.has(inactiveKey)).toBe(true)
  })
})
