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

const RESCUE_COPY = {
  en: {
    title: 'The custom frontend is unavailable',
    description: 'Retry loading the build or restore the bundled interface.',
    retry: 'Retry custom frontend',
    restore: 'Restore bundled frontend'
  },
  zh: {
    title: '自定义前端暂不可用',
    description: '可重试加载构建，或恢复内置界面。',
    retry: '重试自定义前端',
    restore: '恢复内置原版界面'
  }
}

export function renderCustomFrontendRescuePage(directory: string, locale = 'en'): string {
  const language = /^zh(?:-|$)/i.test(locale) ? 'zh' : 'en'
  const copy = RESCUE_COPY[language]
  const escaped = directory.replace(/[&<>"']/g, (character) => ESCAPED_HTML[character])
  return `<!doctype html>
<html lang="${language}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${copy.title}</title>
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
    <h1>${copy.title}</h1>
    <p>${copy.description}</p>
    <code dir="auto">${escaped}</code>
    <nav>
      <a href="${CUSTOM_FRONTEND_RESCUE_RESTORE_URL}">${copy.restore}</a>
      <a href="${CUSTOM_FRONTEND_RESCUE_RETRY_URL}">${copy.retry}</a>
    </nav>
  </main>
</body>
</html>`
}
