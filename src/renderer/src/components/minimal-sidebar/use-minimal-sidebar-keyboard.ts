import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useAppStore } from '@/store/index'
import { selectWorkspaceListOpen } from '@/components/app-rail/app-rail-layout'
import type { Bot } from '../../../../shared/bot-types'
import { canHandleMinimalSidebarSlashShortcut } from './minimal-sidebar-search'

const EMPTY_STRING_SET: ReadonlySet<string> = new Set()

export type MinimalSidebarSshRemoveRequest = {
  readonly targetId: string
  readonly label: string
}

export function useMinimalSidebarModalState() {
  const [newBotOpen, setNewBotOpen] = useState(false)
  const [hiddenDevicesOpen, setHiddenDevicesOpen] = useState(false)
  const [sharingBot, setSharingBot] = useState<Bot | null>(null)
  const [sshRemoveTarget, setSshRemoveTarget] = useState<MinimalSidebarSshRemoveRequest | null>(
    null
  )
  const [managedSshRemoveLabel, setManagedSshRemoveLabel] = useState<string | null>(null)
  return {
    newBotOpen,
    setNewBotOpen,
    hiddenDevicesOpen,
    setHiddenDevicesOpen,
    sharingBot,
    setSharingBot,
    sshRemoveTarget,
    setSshRemoveTarget,
    managedSshRemoveLabel,
    setManagedSshRemoveLabel
  }
}

export function useMinimalSidebarDeletedSessionKeys() {
  const deletedSessionKeysRef = useRef<Set<string>>(new Set())
  const [deletedSessionKeys, setDeletedSessionKeys] =
    useState<ReadonlySet<string>>(EMPTY_STRING_SET)
  const handleMarkSessionDeleted = useCallback((sessionKey: string) => {
    deletedSessionKeysRef.current.add(sessionKey)
    setDeletedSessionKeys(new Set(deletedSessionKeysRef.current))
  }, [])
  return { deletedSessionKeysRef, deletedSessionKeys, handleMarkSessionDeleted }
}

export function useMinimalSidebarSlashShortcut(
  rootRef: RefObject<HTMLDivElement | null>,
  searchInputRef: RefObject<HTMLInputElement | null>
): void {
  const workspaceListOpen = useAppStore(selectWorkspaceListOpen)
  useEffect(() => {
    if (!workspaceListOpen) {
      return
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (canHandleMinimalSidebarSlashShortcut(event, rootRef.current, workspaceListOpen)) {
        event.preventDefault()
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [rootRef, searchInputRef, workspaceListOpen])
}

export function useMinimalSidebarFilterCollapsedBots(filterCollapseKey: string) {
  const [filterCollapsed, setFilterCollapsed] = useState<{
    readonly filterKey: string
    readonly botKeys: readonly string[]
  }>(() => ({ filterKey: '', botKeys: [] }))

  const activeFilterCollapsedKeys = useMemo<ReadonlySet<string>>(
    () =>
      filterCollapsed.filterKey === filterCollapseKey && filterCollapsed.botKeys.length > 0
        ? new Set(filterCollapsed.botKeys)
        : EMPTY_STRING_SET,
    [filterCollapsed, filterCollapseKey]
  )

  const setFilterBotCollapsed = useCallback(
    (botKey: string, collapsed: boolean) => {
      setFilterCollapsed((current) => {
        const prev = current.filterKey === filterCollapseKey ? current.botKeys : []
        const next = collapsed
          ? prev.includes(botKey)
            ? prev
            : [...prev, botKey]
          : prev.filter((key) => key !== botKey)
        return { filterKey: filterCollapseKey, botKeys: next }
      })
    },
    [filterCollapseKey]
  )

  return { activeFilterCollapsedKeys, setFilterBotCollapsed }
}
