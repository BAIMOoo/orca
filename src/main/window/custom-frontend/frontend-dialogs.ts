import { dialog, type BrowserWindow, type MessageBoxOptions } from 'electron'
import { translateMain } from '../../i18n/main-i18n'
import type { CustomFrontendRecoveryReason } from './types'

function messageBox(window: BrowserWindow | null, options: MessageBoxOptions) {
  return window && !window.isDestroyed()
    ? dialog.showMessageBox(window, options)
    : dialog.showMessageBox(options)
}

export async function pickFrontendDirectory(window: BrowserWindow): Promise<string | null> {
  const result = await dialog.showOpenDialog(window, {
    properties: ['openDirectory'],
    title: translateMain(
      'customFrontend.dialogs.picker.title',
      'Choose Custom Frontend Build Folder'
    ),
    buttonLabel: translateMain('customFrontend.dialogs.picker.buttonLabel', 'Select Folder')
  })
  return result.canceled ? null : (result.filePaths[0] ?? null)
}

export async function confirmFrontendTrust(
  window: BrowserWindow,
  directory: string
): Promise<boolean> {
  if (window.isDestroyed()) {
    return false
  }
  const { response } = await messageBox(window, {
    type: 'warning',
    title: translateMain('customFrontend.dialogs.trust.title', 'Trust Custom Frontend Folder?'),
    message: translateMain(
      'customFrontend.dialogs.trust.message',
      "Trust and load Orca's main interface from this local folder?"
    ),
    detail: translateMain(
      'customFrontend.dialogs.trust.detail',
      'Folder:\n{{directory}}\n\nCode in this folder runs with the same desktop permissions as built-in Orca, including reading and writing workspaces, running terminals, and accessing sessions. Future builds written to this folder will remain trusted until you restore the built-in frontend.\n\nBrowser storage (localStorage and IndexedDB) is kept separate from built-in Orca.',
      { directory }
    ),
    buttons: [
      translateMain('customFrontend.dialogs.trust.cancel', 'Cancel'),
      translateMain('customFrontend.dialogs.trust.confirm', 'Trust and Use')
    ],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  })
  return response === 1
}

export async function showInvalidFrontendDirectory(window: BrowserWindow): Promise<void> {
  await messageBox(window, {
    type: 'warning',
    title: translateMain(
      'customFrontend.dialogs.invalidDirectory.title',
      'Cannot Use Selected Folder'
    ),
    message: translateMain(
      'customFrontend.dialogs.invalidDirectory.message',
      'The selected folder cannot be used as a custom frontend.'
    ),
    buttons: [translateMain('customFrontend.dialogs.invalidDirectory.ok', 'OK')]
  })
}

export async function promptFrontendRecovery(
  window: BrowserWindow,
  reason: CustomFrontendRecoveryReason,
  directory: string,
  signal: AbortSignal
): Promise<'restore' | 'retry' | 'quit' | null> {
  const message =
    reason === 'boot_timeout'
      ? translateMain(
          'customFrontend.dialogs.recovery.bootTimeoutMessage',
          'The custom frontend did not become ready within the startup timeout.'
        )
      : reason === 'crashed'
        ? translateMain(
            'customFrontend.dialogs.recovery.crashedMessage',
            'The custom frontend renderer crashed.'
          )
        : translateMain(
            'customFrontend.dialogs.recovery.loadFailedMessage',
            'Orca could not load the custom frontend.'
          )
  const { response } = await messageBox(window, {
    type: 'error',
    title: translateMain('customFrontend.dialogs.recovery.title', 'Custom Frontend Failed to Load'),
    message,
    detail: translateMain(
      'customFrontend.dialogs.recovery.detail',
      'Folder: {{directory}}\n\nRestore the built-in Orca interface to recover immediately while keeping your local terminal sessions safe.',
      { directory }
    ),
    buttons: [
      translateMain('customFrontend.dialogs.recovery.restoreBundled', 'Restore Built-in Frontend'),
      translateMain('customFrontend.dialogs.recovery.retry', 'Retry'),
      translateMain('customFrontend.dialogs.recovery.quit', 'Quit')
    ],
    cancelId: 0,
    defaultId: 0,
    noLink: true,
    signal
  })
  return signal.aborted ? null : ((['restore', 'retry', 'quit'] as const)[response] ?? null)
}

export async function confirmFrontendShortcutRestore(window: BrowserWindow): Promise<boolean> {
  const { response } = await messageBox(window, {
    type: 'warning',
    title: translateMain(
      'customFrontend.dialogs.shortcutRestore.title',
      'Restore Built-in Frontend?'
    ),
    message: translateMain(
      'customFrontend.dialogs.shortcutRestore.message',
      'Switch back to the built-in Orca frontend now?'
    ),
    detail: translateMain(
      'customFrontend.dialogs.shortcutRestore.detail',
      'Local terminal sessions will be preserved during the switch.'
    ),
    buttons: [
      translateMain('customFrontend.dialogs.shortcutRestore.cancel', 'Cancel'),
      translateMain('customFrontend.dialogs.shortcutRestore.confirm', 'Restore Built-in')
    ],
    cancelId: 0,
    defaultId: 0,
    noLink: true
  })
  return response === 1
}

export async function warnFrontendPersistenceFailure(window: BrowserWindow | null): Promise<void> {
  await messageBox(window, {
    type: 'warning',
    title: translateMain(
      'customFrontend.dialogs.persistenceWarning.title',
      'Restored for This Session Only'
    ),
    message: translateMain(
      'customFrontend.dialogs.persistenceWarning.message',
      'Orca switched back to the built-in frontend, but could not update its saved configuration on disk.'
    ),
    detail: translateMain(
      'customFrontend.dialogs.persistenceWarning.detail',
      'If Orca loads the custom frontend again on next launch, start Orca with --disable-custom-frontend or set ORCA_DISABLE_CUSTOM_FRONTEND=1.'
    ),
    buttons: [translateMain('customFrontend.dialogs.persistenceWarning.ok', 'OK')]
  })
}
