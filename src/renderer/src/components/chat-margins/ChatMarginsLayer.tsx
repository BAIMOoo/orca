import './chat-margins.css'
import type { CSSProperties, RefObject } from 'react'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { useDocumentDarkTheme } from '@/hooks/theme/use-document-dark-theme'
import { useBotForWorkspace } from '@/components/bots/bot-workspace'
import { useNativeChatTabOwnerWorktreeId } from '@/components/native-chat/pane/ownership/use-native-chat-tab-owner'
import { executionHostIdForStructuredTarget } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { chatPaneKey } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { NativeChatStructuredViewProps } from '@/components/native-chat/native-chat-view-types'
import type { NativeChatAppearanceStyle } from '@/components/native-chat/appearance/native-chat-appearance-style'
import type { StructuredAgentSubagentRoster } from '../../../../shared/agent-session/view/structured-agent-session-subagent-roster'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import type { SessionLineageNodeStatus } from './chat-margins-contracts'
import { useChatMarginsCopy } from './chat-margins-i18n'
import {
  resetChatMarginMemoDock,
  resetChatMarginTreePanelRect,
  setChatMarginMemoCollapsed,
  setChatMarginMemoFloatingPosition,
  setChatMarginPreferredBriefModelId,
  setChatMarginTreeLayoutDir,
  setChatMarginTreePanelOpen,
  setChatMarginTreePanelRect,
  setChatMarginTreePinned,
  useChatMarginsPrefs
} from './chat-margins-prefs'
import { useChatMarginGeometry } from './use-chat-margin-geometry'
import { useChatMarginLineage } from './use-chat-margin-lineage'
import { resolveCurrentSessionCreatedAt } from './chat-margins-memo-time'
import { openChatMarginTreeNode } from './chat-margins-navigation'
import { useChatMarginMemo } from './use-chat-margin-memo'
import { SessionTreePanel } from './SessionTreePanel'
import { SessionMemoPanel } from './SessionMemoPanel'

export type ChatMarginsLayerProps = {
  pane: Omit<NativeChatStructuredViewProps, 'mode'>
  controller: {
    isWorking: boolean
    subagentRoster: StructuredAgentSubagentRoster
    messages: readonly NativeChatMessage[]
    contextClear?: { clears: number }
    prompts?: readonly unknown[]
    status?: string
  }
  surface: {
    rootRef: RefObject<HTMLDivElement | null>
    appearance: Pick<NativeChatAppearanceStyle, 'colorScheme' | '--chat-content-max-width'>
  }
}

function ChatMarginsLayer({
  pane,
  controller,
  surface
}: ChatMarginsLayerProps): React.JSX.Element | null {
  const copy = useChatMarginsCopy()
  const prefs = useChatMarginsPrefs()
  const documentDark = useDocumentDarkTheme()
  const worktreeId = useNativeChatTabOwnerWorktreeId(pane.tabId)
  const bot = useBotForWorkspace(worktreeId ?? null)
  const paneKey = chatPaneKey(pane.sessionId)
  const executionHostId = executionHostIdForStructuredTarget(pane.target)

  const currentTabTitle = useAppStore((state) => {
    if (!worktreeId) {
      return null
    }
    const tab = state.unifiedTabsByWorktree[worktreeId]?.find((entry) => entry.id === pane.tabId)
    return tab ? (tab.customLabel ?? tab.generatedLabel ?? tab.label ?? null) : null
  })

  const colorScheme: CSSProperties['colorScheme'] = surface.appearance.colorScheme
  const isLight = colorScheme ? colorScheme === 'light' : !documentDark

  const { geometry } = useChatMarginGeometry({
    rootRef: surface.rootRef,
    groupId: pane.groupId,
    tabId: pane.tabId,
    isVisible: pane.isVisible,
    contentMaxWidthToken: surface.appearance['--chat-content-max-width']
  })

  const currentLiveStatus: SessionLineageNodeStatus =
    (controller.prompts?.length ?? 0) > 0
      ? 'needs'
      : controller.status === 'error'
        ? 'failed'
        : controller.isWorking
          ? 'working'
          : 'idle'

  const {
    tree,
    clearedFromSessionId,
    loading: lineageLoading
  } = useChatMarginLineage({
    target: pane.target,
    sessionId: pane.sessionId,
    worktreeId,
    bot,
    subagentRoster: controller.subagentRoster,
    isVisible: pane.isVisible,
    currentTitle: currentTabTitle,
    currentIsWorking: controller.isWorking,
    currentStatus: currentLiveStatus,
    copy
  })

  const sessionCreatedAt = resolveCurrentSessionCreatedAt(tree, pane.sessionId)

  const clearCount = controller.contextClear?.clears ?? 0
  const memoSessionKey = `${executionHostId}:${pane.sessionId}`

  const memo = useChatMarginMemo({
    executionHostId,
    sessionId: pane.sessionId,
    clearedFromSessionId,
    clearCount,
    messages: controller.messages,
    preferredModelId: prefs.preferredBriefModelId,
    isVisible: pane.isVisible,
    copy
  })

  if (!pane.isVisible || geometry.containerWidth <= 0) {
    return null
  }

  return (
    <div
      className={cn('orca-cm-layer', isLight && 'is-light')}
      data-chat-margins-layer="true"
      data-chat-margins-theme={isLight ? 'light' : 'dark'}
    >
      <SessionTreePanel
        rootRef={surface.rootRef}
        sessionKey={memoSessionKey}
        isVisible={pane.isVisible}
        tree={tree}
        geometry={geometry}
        panelOpen={prefs.treePanelOpen}
        pinned={prefs.treePinned}
        layoutDir={prefs.treeLayoutDir}
        panelRect={prefs.treePanelRect}
        copy={copy}
        onChangePanelOpen={setChatMarginTreePanelOpen}
        onChangePinned={setChatMarginTreePinned}
        onChangeLayoutDir={setChatMarginTreeLayoutDir}
        onCommitPanelRect={setChatMarginTreePanelRect}
        onResetPanelRect={resetChatMarginTreePanelRect}
        onSelectNode={(item, toggleBranch) =>
          openChatMarginTreeNode({
            node: item.node,
            currentWorktreeId: worktreeId,
            target: pane.target,
            paneKey,
            onToggleBranch: toggleBranch
          })
        }
      />

      <SessionMemoPanel
        rootRef={surface.rootRef}
        sessionKey={memoSessionKey}
        sessionCreatedAt={sessionCreatedAt}
        sessionCreatedAtLoading={lineageLoading}
        geometry={geometry}
        isVisible={pane.isVisible}
        collapsed={prefs.memoCollapsed}
        lifted={prefs.memoLifted}
        floatingPosition={prefs.memoPosition}
        preferredModelId={prefs.preferredBriefModelId}
        brief={memo.brief}
        notes={memo.notes}
        preClearMemo={memo.preClearMemo}
        preClearCarried={memo.preClearCarried}
        carrying={memo.carrying}
        hydrationStatus={memo.hydrationStatus}
        generating={memo.generating}
        errorMessage={memo.errorMessage}
        noteErrorMessage={memo.noteErrorMessage}
        loadErrorMessage={memo.loadErrorMessage}
        models={memo.models}
        copy={copy}
        onLoadModels={memo.loadModels}
        onRetryLoad={memo.retryLoad}
        onSelectModelId={setChatMarginPreferredBriefModelId}
        onChangeCollapsed={setChatMarginMemoCollapsed}
        onCommitFloatingPosition={setChatMarginMemoFloatingPosition}
        onResetDock={resetChatMarginMemoDock}
        onTriggerBrief={memo.triggerGenerateBrief}
        onAddNote={memo.addNote}
        onUpdateNote={memo.updateNote}
        onDeleteNote={memo.deleteNote}
        onCarryOverPreClear={memo.carryOverPreClearNotes}
      />
    </div>
  )
}

export default ChatMarginsLayer
