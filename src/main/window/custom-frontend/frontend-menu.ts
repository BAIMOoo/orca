import { translateMain } from '../../i18n/main-i18n'
import type { FrontendAction } from './frontend-runtime'
import type { CustomFrontendPublicState } from './types'

export function createCustomFrontendMenu(options: {
  getState: () => CustomFrontendPublicState
  hasMainWindow: () => boolean
  run: (action: FrontendAction) => void
}): Electron.MenuItemConstructorOptions {
  const { mode, directory, updateAvailable } = options.getState()
  const hasWindow = options.hasMainWindow()
  if (mode === 'disabled-by-policy') {
    return {
      label: translateMain(
        'menu.customFrontend.disabledByPolicy',
        'Custom Frontend (Disabled by Policy)'
      ),
      enabled: false
    }
  }
  if (mode === 'disabled-by-safe-mode') {
    return {
      label: translateMain(
        'menu.customFrontend.disabledBySafeMode',
        'Custom Frontend (Disabled in Safe Mode)'
      ),
      enabled: false
    }
  }
  if (mode === 'bundled') {
    return {
      label: translateMain('menu.customFrontend.useCustomFrontend', 'Use Custom Frontend…'),
      enabled: hasWindow,
      click: () => options.run('chooseDirectory')
    }
  }
  const path = directory && directory.length > 60 ? `…${directory.slice(-59)}` : directory
  return {
    label: translateMain('menu.customFrontend.submenuLabel', 'Custom Frontend'),
    submenu: [
      ...(updateAvailable
        ? [
            {
              label: translateMain(
                'menu.customFrontend.updateAvailableReload',
                'New Build Detected — Click to Reload Safely'
              ),
              enabled: hasWindow,
              click: () => options.run('reload')
            }
          ]
        : []),
      {
        label: translateMain(
          'menu.customFrontend.statusSummary',
          'Custom Frontend: {{directory}}',
          { directory: path ?? '' }
        ),
        enabled: false
      },
      {
        label: translateMain('menu.customFrontend.reloadSafely', 'Reload Custom Frontend Safely'),
        enabled: hasWindow,
        click: () => options.run('reload')
      },
      {
        label: translateMain(
          'menu.customFrontend.changeDirectory',
          'Change Custom Frontend Folder…'
        ),
        enabled: hasWindow,
        click: () => options.run('chooseDirectory')
      },
      {
        label: translateMain('menu.customFrontend.restoreBundled', 'Restore Bundled Frontend'),
        click: () => options.run('restoreBundled')
      }
    ]
  }
}
