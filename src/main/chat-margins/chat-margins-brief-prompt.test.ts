import { expect, it } from 'vitest'
import { sanitizeSessionBrief } from './chat-margins-brief-prompt'

it('preserves both sentences of a Chinese brief within the safety cap', () => {
  const brief =
    '本次会话核对了远端主机启动失败的日志，并找到了出错的阶段。修复已经通过本地验证，下一步是在远端重启服务并确认原有会话仍可恢复。'
  expect(sanitizeSessionBrief(brief)).toBe(brief)
})
