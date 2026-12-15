import { dispatchWorkspaceTabCommand } from '@/lib/workspace/tabs/workspace-tab-commands'
import { replayAppKeyDown } from '@/lib/keyboard/app-keyboard-router'
import { activateTabNumberShortcut } from '@/lib/keyboard/tab-number-shortcuts'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../shared/workspace/identity/floating-workspace-id'
import { isModalBackdropShown } from '@/lib/overlay-interaction/visible-overlay'
import { readGlobalCanvasVisibility } from '@/components/global-canvas/core/global-canvas-visibility-store'
import { isFloatingWorkspacePanelFocused } from '@/components/floating-terminal/workspace/floating-workspace-terminal-actions'

function workspaceTabShortcutCovered(): boolean {
  return (
    isModalBackdropShown() ||
    (readGlobalCanvasVisibility().canvasOpen && !isFloatingWorkspacePanelFocused())
  )
}

export function registerTabLifecycleIpcBridge(unsubs: (() => void)[]): void {
  unsubs.push(
    // Why: a focused page is its own process, so main hands its tab chords back to run through
    // the same app shortcut owners a key pressed in Orca's own UI reaches.
    window.api.ui.onBrowserPageTabShortcut((input) =>
      replayAppKeyDown(
        Object.assign(
          new KeyboardEvent('keydown', {
            key: input.key,
            code: input.code,
            altKey: input.alt,
            metaKey: input.meta,
            ctrlKey: input.control,
            shiftKey: input.shift,
            cancelable: true
          }),
          // Why: keybinding matching reads this field, so a double-tap binding matches the replay too.
          { doubleTapModifier: input.doubleTapModifier }
        )
      )
    )
  )
  unsubs.push(
    window.api.ui.onCloseActiveTab((payload) => {
      if (workspaceTabShortcutCovered()) {
        return
      }
      dispatchWorkspaceTabCommand({
        type: 'close',
        ...(payload?.sourceId
          ? { target: { kind: 'browser-source', sourceId: payload.sourceId } as const }
          : {})
      })
    })
  )

  unsubs.push(
    window.api.ui.onSelectFloatingIndex(({ index }) => {
      activateTabNumberShortcut(index, FLOATING_TERMINAL_WORKTREE_ID)
    })
  )

  unsubs.push(
    window.api.ui.onSwitchRecentTab(() => {
      if (workspaceTabShortcutCovered()) {
        return
      }
      dispatchWorkspaceTabCommand({ type: 'previous-recent' })
    })
  )
}
