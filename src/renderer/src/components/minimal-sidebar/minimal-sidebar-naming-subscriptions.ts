import type { AppState } from '@/store/types'
import {
  structuredAgentSessionOwnerForTab,
  structuredAgentSessionTargetForHost
} from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import { isExecutionHostForWorktree } from '@/lib/workspace/ownership/qualified-worktree-execution-owner'
import type { LineageChildRef } from '../../../../shared/sidebar-list/row-types'

type HostFeed = ReturnType<typeof getStructuredAgentSessionStatusFeed>
export type HostSubscriptionMap = Map<HostFeed, { unsubscribe: () => void; release: () => void }>

export function readNamingHostsKey(state: AppState, refs: readonly LineageChildRef[]): string {
  const owners = refs.flatMap((ref) =>
    (state.unifiedTabsByWorktree?.[ref.id] ?? []).flatMap((tab) => {
      const owner =
        tab.contentType === 'agent-session' ? structuredAgentSessionOwnerForTab(state, tab) : null
      return owner &&
        isExecutionHostForWorktree(state, ref.id, ref.hostId, owner) &&
        structuredAgentSessionTargetForHost(owner)
        ? [owner]
        : []
    })
  )
  return [...new Set(owners)].sort().join('\0')
}

// Key by feed instance so host aliases share one listener/activation and retained feeds stay untouched.
export function syncHostSubscriptions(
  subs: HostSubscriptionMap,
  key: string,
  notify?: () => void
): void {
  const desired = new Set(
    (key ? key.split('\0') : []).flatMap((hostId) => {
      const target = structuredAgentSessionTargetForHost(hostId)
      return target ? [getStructuredAgentSessionStatusFeed(target)] : []
    })
  )
  for (const [feed, subscription] of subs) {
    if (!desired.has(feed)) {
      subs.delete(feed)
      subscription.unsubscribe()
      subscription.release()
    }
  }
  for (const feed of desired) {
    if (!subs.has(feed) && notify) {
      subs.set(feed, { unsubscribe: feed.subscribe(notify), release: feed.activate() })
    }
  }
}

export const clearHostSubs = (subs: HostSubscriptionMap) => (): void =>
  syncHostSubscriptions(subs, '')
