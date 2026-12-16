import { mainI18n, translateMain } from '../../i18n/main-i18n'
import { CUSTOM_FRONTEND_RESCUE_RESTORE_URL, CUSTOM_FRONTEND_RESCUE_RETRY_URL } from './types'

export const CUSTOM_FRONTEND_RESCUE_CSP = [
  "default-src 'none'",
  "script-src 'none'",
  "style-src 'unsafe-inline'",
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'"
].join('; ')

export type CustomFrontendRescueAction = 'retry' | 'restore'

export function getRescueActionForUrl(url: string): CustomFrontendRescueAction | null {
  switch (url) {
    case CUSTOM_FRONTEND_RESCUE_RETRY_URL:
      return 'retry'
    case CUSTOM_FRONTEND_RESCUE_RESTORE_URL:
      return 'restore'
    default:
      return null
  }
}

const ESCAPED_HTML: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}

export function renderCustomFrontendRescuePage(
  directory: string,
  locale = mainI18n.language
): string {
  const language = /^[a-z]{2,3}(?:-[a-z0-9]+)*$/i.test(locale) ? locale : 'en'
  const escape = (value: string) =>
    value.replace(/[&<>"']/g, (character) => ESCAPED_HTML[character])
  const copy = {
    title: translateMain('customFrontend.rescuePage.title', 'Custom Frontend Unavailable'),
    heading: translateMain('customFrontend.rescuePage.heading', 'Could not load custom frontend'),
    description: translateMain(
      'customFrontend.rescuePage.description',
      'The approved build folder is missing, unreadable, or its resolved path changed.'
    ),
    directory: translateMain('customFrontend.rescuePage.directoryLabel', 'Approved folder'),
    retry: translateMain('customFrontend.rescuePage.retry', 'Retry Loading'),
    restore: translateMain('customFrontend.rescuePage.restoreBundled', 'Restore Built-in Frontend'),
    hint: translateMain(
      'customFrontend.rescuePage.safeModeHint',
      'Emergency shortcut: {{shortcut}} · CLI safe mode: --disable-custom-frontend',
      { shortcut: process.platform === 'darwin' ? '⌘⌥⇧R' : 'Ctrl+Alt+Shift+R' }
    )
  }
  return `<!doctype html>
<html lang="${language}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(copy.title)}</title>
  <style>
    :root { color-scheme: light dark }
    body { font: 0.875rem/1.5 Geist, sans-serif; margin: 0; color: CanvasText; background: Canvas }
    main { max-width: 45rem; margin: 4rem auto; padding-inline: 2rem }
    h1 { font-size: 1.25rem; font-weight: 600 }
    code { overflow-wrap: anywhere }
    nav { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-block-start: 1.5rem }
    a { color: inherit; border: 1px solid GrayText; border-radius: 0.375rem; padding: 0.5rem 0.75rem }
  </style>
</head>
<body>
  <main>
    <h1>${escape(copy.heading)}</h1>
    <p>${escape(copy.description)}</p>
    <p>${escape(copy.directory)} <code dir="auto">${escape(directory)}</code></p>
    <nav>
      <a href="${CUSTOM_FRONTEND_RESCUE_RESTORE_URL}">${escape(copy.restore)}</a>
      <a href="${CUSTOM_FRONTEND_RESCUE_RETRY_URL}">${escape(copy.retry)}</a>
    </nav>
    <p>${escape(copy.hint)}</p>
  </main>
</body>
</html>`
}
