import { i18n } from '@/i18n/i18n'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { recomputeOn } from '@/lib/recompute-on'
import type {
  ChatMarginGenerateBriefErrorCode,
  ChatMarginSpanPreset,
  ChatMarginTreeNodeKind,
  SessionLineageNodeStatus
} from './chat-margins-contracts'

export type ChatMarginsLocale = 'zh' | 'en'

export type ChatMarginsCopy = {
  locale: ChatMarginsLocale
  treeRegionLabel: string
  treeBadgeLabel: string
  treeHideLabel: string
  treeSpanGroupLabel: string
  spanLabels: Record<ChatMarginSpanPreset, string>
  collapseAll: string
  expandAll: string
  centerView: string
  overviewOpen: string
  overviewTitle: string
  overviewHint: string
  overviewClose: string
  expandBranchLabel: (count: number) => string
  statusLabels: Record<SessionLineageNodeStatus, string>
  kindLabels: Record<ChatMarginTreeNodeKind, string>
  untitledSession: string
  memoRegionLabel: string
  memoTitle: string
  memoDragTitle: string
  memoCreatedPrefix: string
  memoCreatedUnknown: string
  memoCreatedDetailPrefix: string
  memoCreatedJustNow: string
  memoAiBrief: string
  memoGenerating: string
  memoCollapse: string
  memoExpand: string
  memoDock: string
  memoModelPickerLabel: string
  memoModelDefault: string
  memoModelLeavesHistory: string
  memoBriefEmpty: string
  memoAddPlaceholder: string
  memoEditAriaLabel: string
  memoDeleteNoteLabel: string
  memoPreClearToggleShow: string
  memoPreClearToggleHide: string
  memoPreClearCarryOver: string
  memoPreClearCarried: string
  memoPreClearHeading: string
  memoBridgeUnavailable: string
  memoLoading: string
  memoLoadError: string
  memoSaveError: string
  memoRetry: string
  memoPreferredModelUnavailable: string
  briefErrorMessages: Record<ChatMarginGenerateBriefErrorCode, string>
}

const ZH_COPY: ChatMarginsCopy = {
  locale: 'zh',
  treeRegionLabel: '会话派生树',
  treeBadgeLabel: '派生树',
  treeHideLabel: '收起',
  treeSpanGroupLabel: '连线长度三档',
  spanLabels: {
    compact: '紧凑',
    normal: '适中',
    airy: '舒展'
  },
  collapseAll: '全部收起',
  expandAll: '全部展开',
  centerView: '归中',
  overviewOpen: '全景',
  overviewTitle: '会话派生树全景',
  overviewHint: '拖拽平移 · 滚轮缩放 · 双击分支折叠',
  overviewClose: '关闭',
  expandBranchLabel: (count) => `展开其余 ${count} 个节点`,
  statusLabels: {
    working: '进行中',
    needs: '等你处理',
    failed: '异常',
    done: '待收尾',
    settled: '已收尾',
    idle: '空闲'
  },
  kindLabels: {
    root: '根会话',
    chat: '对话',
    item: '任务组',
    worker: 'Worker',
    fork: 'Fork 分支',
    cleared: '清空前',
    remote: '远端',
    subagent: '子代理'
  },
  untitledSession: '当前对话',
  memoRegionLabel: '会话备忘',
  memoTitle: '备忘',
  memoDragTitle: '按住可全窗拖动，双击归位',
  memoCreatedPrefix: '创建于',
  memoCreatedUnknown: '创建时间未知',
  memoCreatedDetailPrefix: '会话创建时间：',
  memoCreatedJustNow: '刚刚',
  memoAiBrief: 'AI 简介',
  memoGenerating: '生成中…',
  memoCollapse: '收起',
  memoExpand: '展开',
  memoDock: '归位',
  memoModelPickerLabel: '选择简介模型',
  memoModelDefault: '自动（默认不选留痕模型）',
  memoModelLeavesHistory: '会留 CLI 历史',
  memoBriefEmpty: '点「AI 简介」总结前因后果，不打扰当前对话。',
  memoAddPlaceholder: '+ 补一句…',
  memoEditAriaLabel: '编辑这条备忘',
  memoDeleteNoteLabel: '删除这条备忘',
  memoPreClearToggleShow: '查看清空前备忘',
  memoPreClearToggleHide: '收起旧备忘',
  memoPreClearCarryOver: '延续短句',
  memoPreClearCarried: '已延续',
  memoPreClearHeading: '清空前备忘',
  memoBridgeUnavailable: '本地备忘服务暂未就绪，改动仅在当前窗口保留。',
  memoLoading: '正在加载备忘…',
  memoLoadError: '备忘读取失败，暂不可写入以免覆盖旧短句。',
  memoSaveError: '备忘保存失败，改动未落盘，请重试。',
  memoRetry: '重试',
  memoPreferredModelUnavailable:
    '无法加载已选择的简介模型，未自动切换为默认模型，请重试或改选其他模型。',
  briefErrorMessages: {
    EMPTY_TRANSCRIPT: '当前对话还没有可总结的内容。',
    NO_AVAILABLE_MODEL: '未找到可用的轻量模型，请先登录任意受支持的 Agent。',
    GENERATION_FAILED: 'AI 简介生成失败，请稍后重试。',
    CANCELLED: '已取消生成简介。',
    TIMEOUT: 'AI 简介生成超时，请稍后重试。'
  }
}

const EN_COPY: ChatMarginsCopy = {
  locale: 'en',
  treeRegionLabel: 'Session tree',
  treeBadgeLabel: 'Tree',
  treeHideLabel: 'Hide',
  treeSpanGroupLabel: 'Branch span presets',
  spanLabels: {
    compact: 'Compact',
    normal: 'Normal',
    airy: 'Airy'
  },
  collapseAll: 'Collapse all',
  expandAll: 'Expand all',
  centerView: 'Center',
  overviewOpen: 'Overview',
  overviewTitle: 'Session Tree Overview',
  overviewHint: 'Drag to pan · Scroll to zoom · Double-click branch to fold',
  overviewClose: 'Close',
  expandBranchLabel: (count) => `Expand ${count} hidden nodes`,
  statusLabels: {
    working: 'Working',
    needs: 'Needs you',
    failed: 'Failed',
    done: 'Done',
    settled: 'Settled',
    idle: 'Idle'
  },
  kindLabels: {
    root: 'Root chat',
    chat: 'Chat',
    item: 'Item group',
    worker: 'Worker',
    fork: 'Fork',
    cleared: 'Pre-/clear',
    remote: 'Remote',
    subagent: 'Subagent'
  },
  untitledSession: 'Current chat',
  memoRegionLabel: 'Session memo',
  memoTitle: 'Memo',
  memoDragTitle: 'Drag anywhere, double-click to dock',
  memoCreatedPrefix: 'Created',
  memoCreatedUnknown: 'Created time unknown',
  memoCreatedDetailPrefix: 'Session created: ',
  memoCreatedJustNow: 'just now',
  memoAiBrief: 'AI Brief',
  memoGenerating: 'Summarizing…',
  memoCollapse: 'Hide',
  memoExpand: 'Expand',
  memoDock: 'Dock',
  memoModelPickerLabel: 'Select brief model',
  memoModelDefault: 'Auto (skip history-leaving models)',
  memoModelLeavesHistory: 'Leaves CLI history',
  memoBriefEmpty: 'Click AI Brief to summarize context without interrupting this chat.',
  memoAddPlaceholder: '+ Add a note…',
  memoEditAriaLabel: 'Edit note',
  memoDeleteNoteLabel: 'Delete note',
  memoPreClearToggleShow: 'View pre-/clear memo',
  memoPreClearToggleHide: 'Hide pre-/clear',
  memoPreClearCarryOver: 'Carry over notes',
  memoPreClearCarried: 'Carried over',
  memoPreClearHeading: 'Before /clear',
  memoBridgeUnavailable: 'Local memo service is not ready yet; edits stay in memory.',
  memoLoading: 'Loading memo…',
  memoLoadError: 'Could not load memo. Retry before editing to protect saved notes.',
  memoSaveError: 'Could not save note changes. Retry to persist.',
  memoRetry: 'Retry',
  memoPreferredModelUnavailable:
    'Could not load the selected brief model. Stopped instead of falling back to the default model; retry or choose another model.',
  briefErrorMessages: {
    EMPTY_TRANSCRIPT: 'There is no conversation content to summarize yet.',
    NO_AVAILABLE_MODEL: 'No lightweight model is available. Sign in to a supported agent first.',
    GENERATION_FAILED: 'Could not generate an AI brief. Try again.',
    CANCELLED: 'Brief generation was cancelled.',
    TIMEOUT: 'Brief generation timed out. Try again.'
  }
}

export function resolveChatMarginsLocale(language?: string | null): ChatMarginsLocale {
  const candidate = (language ?? i18n.language ?? '').toLowerCase()
  return candidate.startsWith('zh') ? 'zh' : 'en'
}

export function getChatMarginsCopy(language?: string | null): ChatMarginsCopy {
  return resolveChatMarginsLocale(language) === 'zh' ? ZH_COPY : EN_COPY
}

export function useChatMarginsCopy(): ChatMarginsCopy {
  const revision = useUiLanguageRevision()
  return recomputeOn([revision], () => getChatMarginsCopy(i18n.language))
}
