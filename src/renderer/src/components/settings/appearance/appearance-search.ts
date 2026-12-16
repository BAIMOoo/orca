import type { SettingsSearchEntry } from '../search/settings-search'
import { getTerminalAppearanceSearchEntries } from '../terminal/terminal-search'
import { getSidebarEntries, getWorkspaceCardLayoutEntry } from './appearance-sidebar-search'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { searchKeywordTranslator, translateSearchKeyword } from '../search/settings-search-keywords'
import { SHOW_UI_LANGUAGE_SETTING } from '@/i18n/supported-languages'
import { getStatusBarToggles } from './appearance-status-bar-search'
import { getUsagePercentageDisplayEntry } from './appearance-usage-percentage-search'
import { getStatusBarUsageFormatEntry } from './appearance-status-bar-usage-format-search'
import { getMenuBarIconEntries, getSystemTrayEntries } from './appearance-system-presence-search'
import { getReduceVisualEffectsEntries } from './appearance-reduce-visual-effects-search'
import { getAppIconEntries } from './appearance-app-icon-search'

const singleEntry = (build: () => SettingsSearchEntry) =>
  createLocalizedCatalog((): SettingsSearchEntry[] => [build()])

const NATIVE_LANGUAGE_WORDS = '语言,語言,언어,言語,Idioma,Langue,Язык,Dil,Sprache'.split(',')

export const getThemeEntries = singleEntry(() => ({
  title: translate('auto.components.settings.appearance.search.71e06350b4', 'Theme'),
  description: translate(
    'auto.components.settings.appearance.search.0709c794f7',
    'Choose how Orca looks in the app window.'
  ),
  keywords: [
    ...translateSearchKeyword('auto.components.settings.appearance.search.262fe1d24f', 'dark'),
    ...translateSearchKeyword('auto.components.settings.appearance.search.44d873fd18', 'light'),
    ...translateSearchKeyword('auto.components.settings.appearance.search.3a9b69d734', 'system'),
    ...translateSearchKeyword(
      'auto.components.settings.appearance.search.matchTerminal',
      'match terminal'
    )
  ]
}))

export const APPEARANCE_EDITOR_THEME_SETTING_ID = 'appearance-editor-theme'

export const getCodeEditorThemeEntries = singleEntry(() => ({
  targetSectionId: APPEARANCE_EDITOR_THEME_SETTING_ID,
  title: translate('settings.appearance.editorTheme.title', 'Editor theme'),
  description: translate(
    'settings.appearance.editorTheme.description',
    'Code editor, diff and notebook colors, apart from the app theme.'
  ),
  keywords: [
    ...translateSearchKeyword('settings.appearance.editorTheme.keyword.editor', 'editor'),
    ...translateSearchKeyword('settings.appearance.editorTheme.keyword.code', 'code'),
    ...translateSearchKeyword('settings.appearance.editorTheme.keyword.monaco', 'monaco', {
      englishOnly: true
    }),
    ...translateSearchKeyword('settings.appearance.editorTheme.keyword.syntax', 'syntax'),
    ...translateSearchKeyword('auto.components.settings.appearance.search.262fe1d24f', 'dark'),
    ...translateSearchKeyword('auto.components.settings.appearance.search.44d873fd18', 'light')
  ]
}))

export const getLanguageEntries = singleEntry(() => ({
  title: translate('settings.appearance.language.title', 'Language'),
  description: translate(
    'settings.appearance.language.description',
    'Choose the language used by the Orca interface.'
  ),
  keywords: [
    ...translateSearchKeyword('settings.appearance.language.title', 'Language'),
    ...translateSearchKeyword(
      'settings.appearance.language.description',
      'Choose the language used by the Orca interface.'
    ),
    ...translateSearchKeyword('settings.appearance.language.system', 'System'),
    ...translateSearchKeyword('settings.appearance.language.english', 'English'),
    ...translateSearchKeyword('settings.appearance.language.chinese', '中文（简体）'),
    ...translateSearchKeyword(
      'settings.appearance.language.chineseTraditional',
      '繁體中文（台灣）'
    ),
    ...translateSearchKeyword('settings.appearance.language.korean', '한국어'),
    ...translateSearchKeyword('settings.appearance.language.japanese', '日本語'),
    ...translateSearchKeyword('settings.appearance.language.spanish', 'Español'),
    ...translateSearchKeyword('settings.appearance.language.french', 'Français'),
    ...translateSearchKeyword('settings.appearance.language.portuguese', 'Português (Brasil)'),
    ...translateSearchKeyword('settings.appearance.language.russian', 'Русский'),
    ...translateSearchKeyword('settings.appearance.language.turkish', 'Türkçe'),
    ...translateSearchKeyword('settings.appearance.language.german', 'Deutsch'),
    // Index native language words in every locale so users can find their language from an unfamiliar UI.
    ...NATIVE_LANGUAGE_WORDS,
    ...translateSearchKeyword(
      'auto.components.settings.appearance.search.language.locale',
      'locale'
    ),
    ...translateSearchKeyword('auto.components.settings.appearance.search.language.i18n', 'i18n'),
    ...translateSearchKeyword(
      'auto.components.settings.appearance.search.language.translation',
      'translation'
    )
  ]
}))

const getZoomEntryCatalog = singleEntry(() => ({
  title: translate('auto.components.settings.appearance.search.37e6b58b0e', 'UI zoom'),
  description: translate(
    'auto.components.settings.appearance.search.adddb91a3d',
    'Scale the entire application interface.'
  ),
  keywords: [
    ...translateSearchKeyword('auto.components.settings.appearance.search.3ae5de6101', 'zoom'),
    ...translateSearchKeyword('auto.components.settings.appearance.search.0952091186', 'scale'),
    ...translateSearchKeyword('auto.components.settings.appearance.search.0c83659f48', 'shortcut')
  ]
}))

export const getZoomEntries = () => (isWebClientLocation() ? [] : getZoomEntryCatalog())

export const getTypographyEntries = singleEntry(() => ({
  title: translate('auto.components.settings.appearance.search.aff6e6afdf', 'IDE font'),
  description: translate(
    'auto.components.settings.appearance.search.07c7c38fac',
    'Choose the font used by the Orca interface.'
  ),
  keywords: [
    ...translateSearchKeyword('auto.components.settings.appearance.search.24094af355', 'font'),
    ...translateSearchKeyword('auto.components.settings.appearance.search.a0e09aed9c', 'typeface'),
    ...translateSearchKeyword(
      'auto.components.settings.appearance.search.8b36fb3f64',
      'typography'
    ),
    ...translateSearchKeyword('auto.components.settings.appearance.search.fab91464dd', 'ide'),
    ...translateSearchKeyword('auto.components.settings.appearance.search.1f2880a9d5', 'orca'),
    ...translateSearchKeyword('auto.components.settings.appearance.search.5095258df2', 'interface'),
    ...translateSearchKeyword('auto.components.settings.appearance.search.36e006efc1', 'app'),
    ...translateSearchKeyword('auto.components.settings.appearance.search.2f12e1aa3a', 'ui')
  ]
}))

export const getFollowSymlinkedDirectoriesEntry = (t: Translate = translate) => {
  const translateSearchKeyword = searchKeywordTranslator(t)
  return {
    title: t('settings.followSymlinkedDirectories', 'Follow symlinked directories'),
    description: t(
      'settings.followSymlinkedDirectoriesDescription',
      'Search linked folders in Quick Open and expand local linked folders in File Explorer.'
    ),
    keywords: [
      ...translateSearchKeyword('settings.followSymlinkedDirectoriesKeywords.symlink', 'symlink'),
      ...translateSearchKeyword(
        'settings.followSymlinkedDirectoriesKeywords.linkedFolder',
        'linked folder'
      ),
      ...translateSearchKeyword(
        'settings.followSymlinkedDirectoriesKeywords.quickOpen',
        'quick open'
      ),
      ...translateSearchKeyword(
        'settings.followSymlinkedDirectoriesKeywords.fileExplorer',
        'file explorer'
      )
    ]
  }
}

export const getLayoutEntries = createLocalizedCatalog((): SettingsSearchEntry[] => [
  {
    title: translate(
      'auto.components.settings.appearance.search.4af9002a0c',
      'Show Git-ignored files'
    ),
    description: translate(
      'auto.components.settings.appearance.search.7164edf71a',
      'Dim files matched by .gitignore in the file explorer.'
    ),
    keywords: [
      ...translateSearchKeyword('auto.components.settings.appearance.search.bce3ac317a', 'git'),
      ...translateSearchKeyword(
        'auto.components.settings.appearance.search.08c86bf58e',
        'gitignore'
      ),
      ...translateSearchKeyword('auto.components.settings.appearance.search.9f2df826ac', 'ignored'),
      ...translateSearchKeyword(
        'auto.components.settings.appearance.search.c1bca1885a',
        'file explorer'
      ),
      ...translateSearchKeyword('auto.components.settings.appearance.search.5bff6a2ef0', 'sidebar'),
      ...translateSearchKeyword('auto.components.settings.appearance.search.648eeada79', 'hide')
    ]
  },
  getFollowSymlinkedDirectoriesEntry()
])

export const getTitlebarEntries = singleEntry(() => ({
  title: translate('auto.components.settings.appearance.search.fb2353b8dd', 'Titlebar app name'),
  description: translate(
    'auto.components.settings.appearance.search.18b4c4c30b',
    'Show Orca in the titlebar.'
  ),
  keywords: [
    ...translateSearchKeyword('auto.components.settings.appearance.search.bed343b03e', 'titlebar'),
    ...translateSearchKeyword('auto.components.settings.appearance.search.1f2880a9d5', 'orca'),
    ...translateSearchKeyword('auto.components.settings.appearance.search.36e006efc1', 'app'),
    ...translateSearchKeyword('auto.components.settings.appearance.search.51f957ce39', 'name'),
    ...translateSearchKeyword('auto.components.settings.appearance.search.a895d0f938', 'brand')
  ]
}))

export const getTilingWindowModeEntry = (t: Translate = translate): SettingsSearchEntry => ({
  title: t('settings.appearance.tilingWindowMode.title', 'Tiling window manager mode'),
  description: t(
    'settings.appearance.tilingWindowMode.description',
    'Hide the minimize and maximize buttons and bring workspace tabs to the top edge. Move and resize the window with your window manager.'
  ),
  keywords: [
    ...translateSearchKeyword(
      'auto.components.settings.appearance.search.bed343b03e',
      'titlebar',
      { aliases: ['Linux', 'Hyprland', 'Sway', 'i3'] },
      t
    )
  ]
})

/** Search entries for every Status Bar control, including the per-provider toggles. */
export const getStatusBarEntries = createLocalizedCatalog((): SettingsSearchEntry[] => [
  getUsagePercentageDisplayEntry(),
  getStatusBarUsageFormatEntry(),
  ...getStatusBarToggles()
])

export const CUSTOM_FRONTEND_SETTING_ID = 'appearance-custom-frontend'

const getCustomFrontendEntryCatalog = singleEntry(() => ({
  targetSectionId: CUSTOM_FRONTEND_SETTING_ID,
  title: translate('settings.appearance.customFrontend.title', 'Custom frontend'),
  description: translate(
    'settings.appearance.customFrontend.description',
    'Load a locally built renderer directory in the main window.'
  ),
  keywords: [
    ...translateSearchKeyword(
      'settings.appearance.customFrontend.keywords.customFrontend',
      'custom frontend'
    ),
    ...translateSearchKeyword(
      'settings.appearance.customFrontend.keywords.localBuild',
      'local build'
    ),
    ...translateSearchKeyword('settings.appearance.customFrontend.keywords.renderer', 'renderer'),
    ...translateSearchKeyword('settings.appearance.customFrontend.keywords.bundled', 'bundled'),
    ...translateSearchKeyword('settings.appearance.customFrontend.keywords.restore', 'restore', {
      aliases: ['orca-ui']
    })
  ]
}))

type CfGet = () => Promise<{ supported?: boolean }>
const cf = { map: new WeakMap<CfGet, boolean | 'pending'>(), subs: new Set<() => void>() }
export const subscribeCustomFrontendSupport = (fn: () => void): (() => void) => {
  cf.subs.add(fn)
  return () => void cf.subs.delete(fn)
}
export const recordCustomFrontendSupport = (fn?: CfGet, ok = false): void => {
  if (fn && cf.map.get(fn) !== ok) {
    cf.map.set(fn, ok)
    cf.subs.forEach((sub) => sub())
  }
}
export const getCustomFrontendEntries = (opts: { showCustomFrontend?: boolean } = {}) => {
  const allow = opts.showCustomFrontend ?? !isWebClientLocation()
  const fn = globalThis.window?.api ? globalThis.window.api.app?.getCustomFrontendState : null
  if (!allow || !fn) {
    return allow && fn === null ? getCustomFrontendEntryCatalog() : []
  }
  const ok = cf.map.get(fn)
  if (ok === undefined) {
    cf.map.set(fn, 'pending')
    const put = (v: boolean) => cf.map.get(fn) === 'pending' && recordCustomFrontendSupport(fn, v)
    void (async () => (await fn())?.supported === true)().then(put, () => put(false))
  }
  return ok === true ? getCustomFrontendEntryCatalog() : []
}

const getAppearanceSectionEntries = createLocalizedCatalog((): SettingsSearchEntry[] => [
  { title: translate('auto.components.settings.AppearancePane.interfaceTitle', 'Interface') },
  { title: translate('auto.components.settings.AppearancePane.terminalTitle', 'Terminal') },
  {
    title: translate('auto.components.settings.AppearancePane.e90c5d745a', 'Window & sidebar'),
    description: translate(
      'auto.components.settings.AppearancePane.windowSidebarSummary',
      'Sidebar, status bar, and file explorer'
    )
  }
])

type AppearancePaneSearchOptions = {
  showDesktopThemeImports?: boolean
  showSystemTray?: boolean
  showMenuBarIcon?: boolean
  showTilingWindowMode?: boolean
  showWorkspaceCardLayout?: boolean
  showCustomFrontend?: boolean
}

export const getAppearancePaneSearchEntries = (options: AppearancePaneSearchOptions = {}) => [
  ...getAppearanceSectionEntries(),
  ...getThemeEntries(),
  ...getCodeEditorThemeEntries(),
  ...(SHOW_UI_LANGUAGE_SETTING ? getLanguageEntries() : []),
  ...getTypographyEntries(),
  ...getZoomEntries(),
  ...getTerminalAppearanceSearchEntries(options),
  ...getLayoutEntries(),
  ...getTitlebarEntries(),
  ...(options.showTilingWindowMode ? [getTilingWindowModeEntry()] : []),
  ...getReduceVisualEffectsEntries(),
  ...getStatusBarEntries(),
  ...getSidebarEntries(),
  ...(options.showWorkspaceCardLayout ? [getWorkspaceCardLayoutEntry()] : []),
  ...getAppIconEntries(),
  ...getSystemTrayEntries(options),
  ...getMenuBarIconEntries(options),
  ...getCustomFrontendEntries(options)
]
