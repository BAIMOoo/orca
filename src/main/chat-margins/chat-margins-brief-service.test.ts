import { expect, it } from 'vitest'
import { briefModels, selectBriefModel } from './chat-margins-brief-models'
import { sanitizeSessionBrief } from './chat-margins-brief-prompt'

it('selects non-history-leaving default model and sanitizes prose output', () => {
  const models = briefModels(['antigravity', 'kimi', 'copilot', 'codex'], {
    defaultTuiAgent: 'antigravity'
  })
  expect(selectBriefModel(models, {})).toMatchObject({
    agentId: 'codex',
    model: 'gpt-5.4-mini',
    leavesCliHistory: false
  })
  expect(selectBriefModel(models, { agentId: 'antigravity' })).toMatchObject({
    agentId: 'antigravity',
    isDefault: false,
    leavesCliHistory: true
  })
  expect(selectBriefModel(briefModels(['kimi', 'copilot'], {}), {})).toBeUndefined()
  expect(
    sanitizeSessionBrief(
      '### 起因：核对启动日志。\n- **已定：**找到了发生故障的阶段。\n下步：验证修复。'
    )
  ).toBe('核对启动日志。找到了发生故障的阶段。')
  expect(sanitizeSessionBrief('\n- ## 总结：\n')).toBe('')
})
