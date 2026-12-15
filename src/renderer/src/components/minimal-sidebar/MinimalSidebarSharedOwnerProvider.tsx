import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PropsWithChildren
} from 'react'
import {
  closeCanvas,
  useCanvasOpen
} from '@/components/global-canvas/core/global-canvas-visibility-store'
import { MinimalSidebarBotSubscriptions } from './MinimalSidebarBotSubscriptions'
import { useMinimalSidebarController } from './use-minimal-sidebar-controller'

type Controller = ReturnType<typeof useMinimalSidebarController>
type SharedOwner = {
  controller: Controller
  rootRef: React.RefObject<HTMLDivElement | null>
  searchInputRef: React.RefObject<HTMLInputElement | null>
  bindOpenTarget: (callback: () => void) => () => void
}

function createSidebarOwnerSource() {
  let value: SharedOwner | null = null
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => value,
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    publish(next: SharedOwner | null): void {
      if (next !== value) {
        value = next
        for (const listener of listeners) {
          listener()
        }
      }
    }
  }
}

type SidebarOwnerSource = ReturnType<typeof createSidebarOwnerSource>
const SidebarOwnerContext = createContext<SidebarOwnerSource | null>(null)
const emptySource = { getSnapshot: () => null, subscribe: () => () => {} }

export function useMinimalSidebarHasOwnerProvider(): boolean {
  return useContext(SidebarOwnerContext) !== null
}

export function useMinimalSidebarSharedOwner(): SharedOwner | null {
  const source = useContext(SidebarOwnerContext) ?? emptySource
  return useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot)
}

export function useMinimalSidebarCanvasData() {
  const owner = useMinimalSidebarSharedOwner()
  const controller = owner?.controller
  return useMemo(() => {
    if (!controller) {
      return null
    }
    const {
      allActiveRows,
      settledRows,
      allBotView,
      allProjectTree,
      handleSelectRow,
      handleSettleRow,
      handleRestoreRow,
      now
    } = controller
    return {
      allActiveRows,
      settledRows,
      allBotView,
      allProjectTree,
      hosts: controller.canvasHosts,
      now,
      openConversation: (row: Parameters<typeof handleSelectRow>[0]) => {
        closeCanvas()
        handleSelectRow(row)
      },
      settleConversation: handleSettleRow,
      restoreConversation: handleRestoreRow
    }
  }, [controller])
}

type OwnerProps = { sidebarOpen: boolean; onOpenTarget?: () => void }

function RunningOwner({
  source,
  sidebarOpen,
  onOpenTarget
}: OwnerProps & { source: SidebarOwnerSource }): React.JSX.Element {
  const rootRef = useRef<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const boundOpenTarget = useRef<(() => void) | null>(null)
  const bindOpenTarget = useCallback((callback: () => void) => {
    boundOpenTarget.current = callback
    return () => {
      if (boundOpenTarget.current === callback) {
        boundOpenTarget.current = null
      }
    }
  }, [])
  const notifyOpenTarget = useCallback(() => {
    const callback = boundOpenTarget.current ?? onOpenTarget
    callback?.()
  }, [onOpenTarget])
  const ctrl = useMinimalSidebarController(notifyOpenTarget, rootRef, searchInputRef, sidebarOpen)
  const owner = useMemo(
    () => ({ controller: ctrl, rootRef, searchInputRef, bindOpenTarget }),
    [ctrl, bindOpenTarget]
  )
  useLayoutEffect(() => {
    source.publish(owner)
  }, [owner, source])
  useLayoutEffect(() => () => source.publish(null), [source])
  return (
    <MinimalSidebarBotSubscriptions
      bots={ctrl.subscriptionBots}
      itemsSubscribedBotKeys={ctrl.itemsSubscribedBotKeys}
      chatSubscribedBotKeys={ctrl.chatSubscribedBotKeys}
      cache={ctrl.liveCache}
    />
  )
}

export function MinimalSidebarOwner({
  children,
  ...props
}: PropsWithChildren<OwnerProps>): React.JSX.Element {
  const [source] = useState(createSidebarOwnerSource)
  return (
    <SidebarOwnerContext.Provider value={source}>
      <RunningOwner source={source} {...props} />
      {children}
    </SidebarOwnerContext.Provider>
  )
}

function EnabledOwner(
  props: OwnerProps & { source: SidebarOwnerSource }
): React.JSX.Element | null {
  const canvasOpen = useCanvasOpen()
  return props.sidebarOpen || canvasOpen ? <RunningOwner {...props} /> : null
}

export function MinimalSidebarSharedOwnerProvider({
  minimalSidebarEnabled,
  children,
  ...props
}: PropsWithChildren<OwnerProps & { minimalSidebarEnabled: boolean }>): React.JSX.Element {
  const [source] = useState(createSidebarOwnerSource)
  useEffect(() => {
    if (!minimalSidebarEnabled) {
      closeCanvas()
    }
  }, [minimalSidebarEnabled])
  return (
    <SidebarOwnerContext.Provider value={source}>
      {minimalSidebarEnabled ? <EnabledOwner source={source} {...props} /> : null}
      {children}
    </SidebarOwnerContext.Provider>
  )
}
