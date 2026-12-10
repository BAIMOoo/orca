import { useMemo, useSyncExternalStore } from 'react'
import { useAppStore } from '@/store/index'
import { selectSidebarChildrenByParentIdentity } from '@/store/slices/worktrees/metadata/cross-store-lineage-parents'
import { useAppStoreWithHostStatuses } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { botRefKey } from '@/lib/bot-hosts'
import {
  readBotHostState,
  readBotItemsNeedingOwner,
  readBotPairedServerAsk,
  subscribeToBotChanges
} from '@/lib/bot-catalog-snapshot'
import {
  readBotItemsSeen,
  readBotItemsSeenVersion,
  subscribeBotItemsSeen
} from '@/lib/bot-items-seen'
import { isBotHostDown } from '@/lib/bot-host-views'
import { useBotsStatusWorkers } from '@/lib/bot-own-work'
import { recomputeOn } from '@/lib/recompute-on'
import { botItemsLastRead } from '@/components/bots/items/use-bot-items'
import {
  selectBotStoreInstallationId,
  selectStampedBotWorktrees
} from '@/components/bots/use-bot-worker-statuses'
import type { Bot } from '../../../../shared/bot-types'
import { getBotWorkerWorktrees, isBotHome } from '../../../../shared/bots/bot-homes'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { Worktree } from '../../../../shared/worktree/types'
import type { MinimalSidebarBotItemsEntry } from './MinimalSidebarBotSubscriptions'

export type MinimalSidebarBotWorkersState = {
  readonly homeByBotKey: ReadonlyMap<string, FolderWorkspace>
  readonly pairs: readonly { readonly bot: Bot; readonly home: FolderWorkspace }[]
  readonly workersByHome: readonly (readonly Worktree[])[]
  readonly statusWorkersByHome: readonly (readonly Worktree[])[]
  readonly botMetaSnapshot: string
  readonly itemsByBotKey: ReadonlyMap<string, MinimalSidebarBotItemsEntry>
  readonly botSeenCursorByBotKey: ReadonlyMap<string, number>
}

export function useMinimalSidebarBotWorkers(
  orderedBots: readonly Bot[],
  botHomes: readonly FolderWorkspace[],
  liveItemsByBotKey: ReadonlyMap<string, MinimalSidebarBotItemsEntry>
): MinimalSidebarBotWorkersState {
  const childrenByParent = useAppStoreWithHostStatuses(selectSidebarChildrenByParentIdentity)
  const stampedBotWorktrees = useAppStore(selectStampedBotWorktrees)
  const botItemsSeenVersion = useSyncExternalStore(
    subscribeBotItemsSeen,
    readBotItemsSeenVersion,
    readBotItemsSeenVersion
  )

  const botWithHome = useMemo(() => {
    const homeByBotKey = new Map<string, FolderWorkspace>()
    const pairs: { bot: Bot; home: FolderWorkspace }[] = []
    for (const bot of orderedBots) {
      const home = botHomes.find((workspace) => isBotHome(workspace, bot))
      if (home) {
        homeByBotKey.set(botRefKey(bot), home)
        pairs.push({ bot, home })
      }
    }
    return { homeByBotKey, pairs }
  }, [orderedBots, botHomes])

  const installationKey = useAppStoreWithHostStatuses((s, statuses) =>
    botWithHome.pairs
      .map(({ bot }) => selectBotStoreInstallationId(s, statuses, bot.hostId) ?? '')
      .join('\n')
  )
  const workersByHome = useMemo(() => {
    const installationIds = installationKey.split('\n')
    return botWithHome.pairs.map(
      ({ home, bot }, index) =>
        getBotWorkerWorktrees(home, childrenByParent, {
          rows: stampedBotWorktrees,
          owner: {
            botId: bot.id,
            hostId: bot.hostId,
            installationId: installationIds[index] || undefined
          }
        }).childWorktrees
    )
  }, [botWithHome.pairs, childrenByParent, stampedBotWorktrees, installationKey])

  const statusInputs = useMemo(
    () => botWithHome.pairs.map(({ bot }, index) => ({ bot, workers: workersByHome[index]! })),
    [botWithHome.pairs, workersByHome]
  )
  const statusWorkersByHome = useBotsStatusWorkers(statusInputs)

  const botMetaSnapshot = useSyncExternalStore(
    subscribeToBotChanges,
    () =>
      orderedBots
        .map((bot) => {
          const down = isBotHostDown(bot.hostId) || readBotHostState(bot.hostId) !== 'live'
          const needs = down || bot.paused ? 0 : (readBotItemsNeedingOwner(bot) ?? 0)
          const ask = !down && !bot.paused && readBotPairedServerAsk(bot) ? '1' : '0'
          return `${down ? '1' : '0'}:${needs}:${ask}`
        })
        .join('|'),
    () => ''
  )

  const itemsByBotKey = useMemo<ReadonlyMap<string, MinimalSidebarBotItemsEntry>>(() => {
    const merged = new Map(liveItemsByBotKey)
    for (const bot of orderedBots) {
      const key = botRefKey(bot)
      if (merged.has(key)) {
        continue
      }
      const cached = botItemsLastRead(bot)
      if (cached) {
        merged.set(key, { items: cached })
      }
    }
    return merged
  }, [liveItemsByBotKey, orderedBots])

  const botSeenCursorByBotKey = useMemo(
    () =>
      recomputeOn(
        [botItemsSeenVersion],
        () => new Map(orderedBots.map((bot) => [botRefKey(bot), readBotItemsSeen(bot)]))
      ),
    [orderedBots, botItemsSeenVersion]
  )

  return {
    homeByBotKey: botWithHome.homeByBotKey,
    pairs: botWithHome.pairs,
    workersByHome,
    statusWorkersByHome,
    botMetaSnapshot,
    itemsByBotKey,
    botSeenCursorByBotKey
  }
}
