import { describe, expect, it } from 'vitest'
import enCatalog from '../../../../i18n/locales/en.json'
import zhCatalog from '../../../../i18n/locales/zh.json'

const PLACEHOLDER_RE = /\{\{[^}]+\}\}/g

function placeholdersOf(text: string): string[] {
  return [...(text.match(PLACEHOLDER_RE) ?? [])].sort()
}

describe('globalCanvas i18n catalogs (en + zh)', () => {
  const enGlobalCanvas: Record<string, string> = enCatalog.globalCanvas
  const zhGlobalCanvas: Record<string, string> = zhCatalog.globalCanvas

  it('keeps identical key sets and interpolation placeholders across en and zh', () => {
    expect(Object.keys(enGlobalCanvas).sort()).toEqual(Object.keys(zhGlobalCanvas).sort())

    for (const [key, enValue] of Object.entries(enGlobalCanvas)) {
      const zhValue = zhGlobalCanvas[key]
      expect(typeof zhValue).toBe('string')
      expect(zhValue.trim().length).toBeGreaterThan(0)
      expect(placeholdersOf(zhValue)).toEqual(placeholdersOf(enValue))
    }
  })

  it('uses Glossary plain Chinese labels and avoids abstract jargon', () => {
    expect(zhGlobalCanvas.canvasShort).toBe('画布')
    expect(zhGlobalCanvas.title).toBe('全局画布')
    expect(zhGlobalCanvas.groupByHost).toBe('按电脑')
    expect(zhGlobalCanvas.groupByProject).toBe('按项目/Bot')
    expect(zhGlobalCanvas.scopeActive).toBe('活跃')
    expect(zhGlobalCanvas.scope7d).toBe('近 7 天')
    expect(zhGlobalCanvas.scopeWithSettled).toBe('含已收尾')
    expect(zhGlobalCanvas.jumpNextAttention).toBe('跳下一条待处理')
    expect(zhGlobalCanvas.viewDetails).toBe('看明细')
    expect(zhGlobalCanvas.tuckToTray).toBe('收起到托盘')
    expect(zhGlobalCanvas.markAsSettled).toBe('标为已收尾')
    expect(zhGlobalCanvas.openFullConversation).toBe('切入完整对话')
    expect(zhGlobalCanvas.remoteNotReported).toBe('远端未上报')

    const joinedZh = Object.values(zhGlobalCanvas).join(' ')
    expect(joinedZh).not.toContain('收件箱')
    expect(joinedZh).not.toContain('赛博控制室')
    expect(joinedZh).not.toContain('仪表盘')
  })
})
