import { i18n } from '@/i18n/i18n'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { recomputeOn } from '@/lib/recompute-on'
import type {
  ChatMarginGenerateBriefErrorCode,
  ChatMarginTreeNodeKind,
  SessionLineageNodeStatus
} from './chat-margins-contracts'

export type ChatMarginsLocale = 'zh' | 'en'

export type ChatMarginsCopy = {
  locale: ChatMarginsLocale
  treeRegionLabel: string
  treeBadgeLabel: string
  treeOpenCanvas: string
  treeNodeCount: (count: number) => string
  treeDirectAndTotal: (direct: number, total: number) => string
  treeRelatedTotal: (total: number) => string
  treeRelatedNodesSummary: (total: number) => string
  treeJumpParentTitle: (label: string) => string
  treeCurrentOpenTitle: string
  treeOpenCanvasTitle: string
  treeAllIdle: string
  treeActiveCount: (status: 'needs' | 'failed' | 'working' | 'done', count: number) => string
  treeDragTitle: string
  treeDirHorizontal: string
  treeDirVertical: string
  treeDirSwitchTitle: string
  treePinLabel: string
  treeUnpinnedLabel: string
  treePinTitle: string
  treeMaximizeLabel: string
  treeRestoreLabel: string
  treeMaximizeTitle: string
  treeCloseLabel: string
  treeResizeTitle: string
  treeFocusCurrent: string
  treeFitView: string
  treeFoldSiblings: string
  treeExpandAll: string
  treeZoomIn: string
  treeZoomOut: string
  treeTruncatedHint: string
  treeFoldBranchLabel: string
  expandBranchLabel: (count: number) => string
  treeCreatedPrefix: string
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
  treeOpenCanvas: '画布 ↗',
  treeNodeCount: (count) => `${count} 节点`,
  treeDirectAndTotal: (direct, total) => `${direct} 直属 · 共 ${total}`,
  treeRelatedTotal: (total) => `共 ${total} 关联`,
  treeRelatedNodesSummary: (total) => `共 ${total} 个关联节点`,
  treeJumpParentTitle: (label) => `跳回父会话：${label}`,
  treeCurrentOpenTitle: '当前会话（点击打开悬浮画布）',
  treeOpenCanvasTitle: '打开派生树悬浮无限画布',
  treeAllIdle: '全部空闲',
  treeActiveCount: (status, count) => {
    switch (status) {
      case 'needs':
        return `${count} 等你`
      case 'failed':
        return `${count} 异常`
      case 'working':
        return `${count} 进行中`
      case 'done':
        return `${count} 待收尾`
    }
  },
  treeDragTitle: '按住可全窗自由拖动，双击归位',
  treeDirHorizontal: '横排',
  treeDirVertical: '竖排',
  treeDirSwitchTitle: '切换横排 / 竖排布局',
  treePinLabel: '钉住',
  treeUnpinnedLabel: '未钉住',
  treePinTitle: '钉住时点击对话正文保持展开，取消钉住后点正文自动收起',
  treeMaximizeLabel: '放大',
  treeRestoreLabel: '还原',
  treeMaximizeTitle: '在当前窗格内放大或还原画布面板',
  treeCloseLabel: '收起',
  treeResizeTitle: '拖拽调整面板宽高',
  treeFocusCurrent: '定位当前',
  treeFitView: '全览',
  treeFoldSiblings: '收起旁支',
  treeExpandAll: '展开全部',
  treeZoomIn: '放大视图',
  treeZoomOut: '缩小视图',
  treeTruncatedHint: '部分更深分支已达上限截断',
  treeFoldBranchLabel: '收起该分支',
  expandBranchLabel: (count) => `展开其余 ${count} 个节点`,
  treeCreatedPrefix: '创建',
  statusLabels: {
    working: '进行中',
    needs: '等你处理',
    failed: '异常失败',
    done: '待收尾',
    settled: '已收尾',
    idle: '空闲'
  },
  kindLabels: {
    root: '根会话',
    chat: '对话',
    item: '任务组',
    worker: 'Worker',
    fork: 'Fork',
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
  treeOpenCanvas: 'Canvas ↗',
  treeNodeCount: (count) => `${count} nodes`,
  treeDirectAndTotal: (direct, total) => `${direct} direct · ${total} total`,
  treeRelatedTotal: (total) => `${total} linked`,
  treeRelatedNodesSummary: (total) => `${total} related nodes`,
  treeJumpParentTitle: (label) => `Jump to parent: ${label}`,
  treeCurrentOpenTitle: 'Current session (click to open floating canvas)',
  treeOpenCanvasTitle: 'Open floating infinite session tree canvas',
  treeAllIdle: 'All idle',
  treeActiveCount: (status, count) => {
    switch (status) {
      case 'needs':
        return `${count} needs you`
      case 'failed':
        return `${count} failed`
      case 'working':
        return `${count} working`
      case 'done':
        return `${count} done`
    }
  },
  treeDragTitle: 'Drag anywhere, double-click to reset',
  treeDirHorizontal: 'Horizontal',
  treeDirVertical: 'Vertical',
  treeDirSwitchTitle: 'Switch horizontal / vertical layout',
  treePinLabel: 'Pinned',
  treeUnpinnedLabel: 'Unpinned',
  treePinTitle: 'Keep open when clicking chat; unpin to auto-hide on outside click',
  treeMaximizeLabel: 'Expand',
  treeRestoreLabel: 'Restore',
  treeMaximizeTitle: 'Expand or restore floating canvas within this pane',
  treeCloseLabel: 'Close',
  treeResizeTitle: 'Drag to resize canvas panel',
  treeFocusCurrent: 'Current',
  treeFitView: 'Fit',
  treeFoldSiblings: 'Fold others',
  treeExpandAll: 'Expand all',
  treeZoomIn: 'Zoom in',
  treeZoomOut: 'Zoom out',
  treeTruncatedHint: 'Deeper branches truncated at limit',
  treeFoldBranchLabel: 'Fold branch',
  expandBranchLabel: (count) => `Expand ${count} hidden nodes`,
  treeCreatedPrefix: 'Created',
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
