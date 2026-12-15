import { KEYBINDING_DEFINITIONS } from '../../../../shared/keybindings/definitions'
import {
  keybindingMatchesAction,
  keybindingMatchesInput
} from '../../../../shared/keybindings/matching'
import { textInputOwnsComposition } from '../../../../shared/keybindings/text-input-shortcut-policy'
import type {
  KeybindingActionId,
  KeybindingOverrides,
  PhysicalModifierToken
} from '../../../../shared/keybindings/types'
import { matchesRecentTabSwitcherChord } from '../../../../shared/keybindings/window-shortcut-policy'
import { isFloatingWorkspaceKeyTarget } from '@/components/floating-terminal/workspace/floating-workspace-terminal-actions'
import type { ShortcutDispatchInput } from '@/lib/app-commands/app-command-handlers'
import { isEditableTarget } from '@/lib/text-input/focus/editable-target'
import { readGlobalCanvasVisibility } from './core/global-canvas-visibility-store'

const textEditingBindings = [
  'Mod+C',
  'Mod+V',
  'Mod+Shift+V',
  'Mod+X',
  'Mod+A',
  'Mod+Z',
  'Mod+Shift+Z',
  'Mod+Y'
]

const coveredActions = new Set<KeybindingActionId>(
  KEYBINDING_DEFINITIONS.filter(
    ({ scope, id }) =>
      scope === 'tabs' ||
      scope === 'editor' ||
      scope === 'chat' ||
      scope === 'browser' ||
      (id.startsWith('terminal.') &&
        ![
          'terminal.copySelection',
          'terminal.selectAll',
          'terminal.paste',
          'terminal.switchInputSource'
        ].includes(id))
  ).map(({ id }) => id)
)

export function canvasCoversWorkbenchAction(action: KeybindingActionId): boolean {
  return (
    readGlobalCanvasVisibility().canvasOpen &&
    coveredActions.has(action) &&
    !isFloatingWorkspaceKeyTarget(document.activeElement)
  )
}

export function claimCoveredWorkbenchKey(
  event: KeyboardEvent & { doubleTapModifier?: PhysicalModifierToken },
  platform: NodeJS.Platform,
  keybindings: KeybindingOverrides,
  doubleTapModifier = event.doubleTapModifier
): boolean {
  if (
    !readGlobalCanvasVisibility().canvasOpen ||
    isFloatingWorkspaceKeyTarget(event.target) ||
    textInputOwnsComposition(event)
  ) {
    return false
  }
  const input = doubleTapModifier ? { doubleTapModifier } : event
  const matches = (actionId: KeybindingActionId): boolean =>
    keybindingMatchesAction(actionId, input, platform, keybindings)
  if (matches('sidebar.left.toggle')) {
    return false
  }
  if (
    textEditingBindings.some((binding) => keybindingMatchesInput(binding, input, platform)) &&
    (isEditableTarget(event.target) || window.getSelection()?.toString())
  ) {
    return false
  }
  const covered =
    matchesRecentTabSwitcherChord(input, platform, keybindings) || [...coveredActions].some(matches)
  if (covered) {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  return covered
}

export function dispatchCanvasAwareShortcut(
  event: KeyboardEvent & { doubleTapModifier?: PhysicalModifierToken },
  detectedModifier: PhysicalModifierToken | undefined,
  platform: NodeJS.Platform,
  keybindings: KeybindingOverrides,
  dispatch: (input: ShortcutDispatchInput) => void
): void {
  if (
    event.repeat ||
    (detectedModifier && claimCoveredWorkbenchKey(event, platform, keybindings, detectedModifier))
  ) {
    return
  }
  const doubleTapModifier = detectedModifier ?? event.doubleTapModifier
  // Synthetic input matches double-tap bindings alone.
  const chord = doubleTapModifier
    ? { doubleTapModifier }
    : {
        key: event.key,
        code: event.code,
        altKey: event.altKey,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        shiftKey: event.shiftKey
      }
  dispatch({
    ...chord,
    isComposing: event.isComposing,
    altGraph: event.getModifierState('AltGraph'),
    target: event.target,
    defaultPrevented: event.defaultPrevented,
    preventDefault: () => event.preventDefault()
  })
}
