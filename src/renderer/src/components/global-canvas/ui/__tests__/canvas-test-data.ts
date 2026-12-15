import { vi } from 'vitest'
import type {
  CanvasHostHubModel,
  CanvasLineageEdgeModel,
  CanvasProjectFrameModel,
  CanvasQuickPeekState,
  CanvasSessionCardModel,
  GlobalCanvasBoardProps,
  GlobalCanvasNoteRecord
} from '../global-canvas-ui-types'

export const TEST_NOW = 1_700_000_600_000

export function makeHostHub(
  overrides: Partial<CanvasHostHubModel> & { hostId: string }
): CanvasHostHubModel {
  return {
    environmentId: overrides.isLocal ? null : `env-${overrides.hostId}`,
    label: overrides.hostId,
    isLocal: false,
    connectionState: 'connected',
    isOnline: true,
    sessionCount: 2,
    attentionCount: 0,
    workingCount: 0,
    resources: {
      status: 'ready',
      hostMemoryUsedBytes: 16 * 1024 ** 3,
      hostMemoryTotalBytes: 32 * 1024 ** 3,
      hostMemoryPercent: 50,
      cpuCoreCount: 16,
      loadAverage1m: 2.4,
      trackedProcessCpuPercent: 24,
      trackedProcessMemoryBytes: 4.5 * 1024 ** 3,
      appMemoryBytes: 1.1 * 1024 ** 3,
      appCpuPercent: 6,
      breakdownSupported: true,
      breakdown: {
        app: { cpu: 6, memory: 1.1 * 1024 ** 3 },
        agents: { count: 3, cpu: 14, memory: 2.6 * 1024 ** 3 },
        terminals: { count: 4, cpu: 4, memory: 0.8 * 1024 ** 3 },
        worktrees: [
          {
            id: 'wt-1',
            label: 'orca / main',
            cpu: 10,
            memory: 1.8 * 1024 ** 3,
            sessionCount: 2
          }
        ]
      }
    },
    ...overrides
  }
}

export function makeSessionCard(
  overrides: Partial<CanvasSessionCardModel> & { rowKey: string }
): CanvasSessionCardModel {
  return {
    hostId: 'local',
    hostLabel: 'home-win10',
    groupKey: 'proj-orca',
    groupLabel: 'Orca Dev CTO',
    groupKind: 'bot',
    title: `Session ${overrides.rowKey}`,
    kind: 'bot-chat',
    visualState: 'idle',
    canSettle: true,
    lastActivityAt: TEST_NOW - 180_000,
    summaryPreview: 'Latest progress summary for this session.',
    contextUsagePercent: null,
    tuckedInTray: false,
    slotOrder: 0,
    ...overrides
  }
}

export function makeNoteRecord(
  overrides: Partial<GlobalCanvasNoteRecord> & { id: string }
): GlobalCanvasNoteRecord {
  return {
    text: 'Cross-machine coordination reminder',
    x: 420,
    y: 360,
    color: 'amber',
    createdAt: TEST_NOW - 60_000,
    updatedAt: TEST_NOW - 30_000,
    ...overrides
  }
}

export function makeQuickPeekState(
  overrides: Partial<CanvasQuickPeekState> & { rowKey: string }
): CanvasQuickPeekState {
  return {
    loading: false,
    error: null,
    sessionBrief: {
      text: 'Cached Chat Margins brief describing context.',
      updatedAt: TEST_NOW - 40_000,
      epoch: 3
    },
    messages: [
      {
        id: 'm1',
        role: 'user',
        text: 'Check the cross-host dispatch logs.',
        timestamp: TEST_NOW - 120_000
      },
      {
        id: 'm2',
        role: 'assistant',
        text: 'Verified 2 active remote dispatches.',
        timestamp: TEST_NOW - 60_000
      }
    ],
    fallbackSummary: null,
    contextUsagePercent: null,
    ...overrides
  }
}

export function makeBoardProps(
  overrides: Partial<GlobalCanvasBoardProps> = {}
): GlobalCanvasBoardProps {
  const localHost = makeHostHub({
    hostId: 'local',
    label: 'home-win10',
    isLocal: true,
    attentionCount: 1,
    workingCount: 1
  })
  const remoteHost = makeHostHub({
    hostId: 'runtime:mac-mini',
    environmentId: 'mac-mini',
    label: 'Mac Mini',
    isLocal: false,
    sessionCount: 1,
    resources: {
      status: 'ready',
      hostMemoryUsedBytes: 11.2 * 1024 ** 3,
      hostMemoryTotalBytes: 16 * 1024 ** 3,
      hostMemoryPercent: 70,
      cpuCoreCount: 10,
      appMemoryBytes: 0.8 * 1024 ** 3,
      breakdownSupported: false,
      breakdown: {
        worktrees: [
          {
            id: 'wt-mac',
            label: 'ember-proxy',
            cpu: 18,
            memory: 2.1 * 1024 ** 3,
            sessionCount: 1
          }
        ]
      }
    }
  })

  const cards: CanvasSessionCardModel[] = [
    makeSessionCard({
      rowKey: 'card-need',
      hostId: 'local',
      hostLabel: 'home-win10',
      title: 'Need approval on release plan',
      visualState: 'needs_you',
      canSettle: false,
      slotOrder: 0
    }),
    makeSessionCard({
      rowKey: 'card-work',
      hostId: 'local',
      hostLabel: 'home-win10',
      title: 'Wave 2 integration build',
      visualState: 'working',
      canSettle: false,
      contextUsagePercent: 84,
      slotOrder: 1
    }),
    makeSessionCard({
      rowKey: 'card-fail',
      hostId: 'runtime:mac-mini',
      hostLabel: 'Mac Mini',
      groupKey: 'proj-ember',
      groupLabel: 'ember-proxy',
      groupKind: 'project',
      title: 'Remote proxy latency check',
      visualState: 'failed',
      canSettle: true,
      slotOrder: 2
    }),
    makeSessionCard({
      rowKey: 'card-settled',
      hostId: 'runtime:mac-mini',
      hostLabel: 'Mac Mini',
      groupKey: 'proj-ember',
      groupLabel: 'ember-proxy',
      groupKind: 'project',
      title: 'Completed skill sync',
      visualState: 'settled',
      canSettle: false,
      slotOrder: 3
    })
  ]

  const edges: CanvasLineageEdgeModel[] = [
    {
      id: 'edge-same',
      fromRowKey: 'card-need',
      toRowKey: 'card-work',
      kind: 'same-host',
      source: 'orchestration'
    },
    {
      id: 'edge-cross',
      fromRowKey: 'card-work',
      toRowKey: 'card-fail',
      kind: 'cross-host',
      source: 'remote-dispatch'
    }
  ]

  const projectFrames: CanvasProjectFrameModel[] = [
    {
      groupKey: 'proj-orca',
      label: 'Orca Dev CTO',
      kind: 'bot',
      x: 24,
      y: 164,
      width: 300,
      height: 360,
      sessionCount: 2
    },
    {
      groupKey: 'proj-ember',
      label: 'ember-proxy',
      kind: 'project',
      x: 360,
      y: 164,
      width: 300,
      height: 360,
      sessionCount: 2
    }
  ]

  return {
    hosts: [localHost, remoteHost],
    cards,
    cardPositions: {
      'card-need': { x: 40, y: 180 },
      'card-work': { x: 56, y: 344 },
      'card-fail': { x: 344, y: 180 },
      'card-settled': { x: 344, y: 344 }
    },
    hostPositions: {
      local: { x: 40, y: 24 },
      'runtime:mac-mini': { x: 344, y: 24 }
    },
    projectFrames,
    edges,
    notes: [makeNoteRecord({ id: 'note-1' })],
    trayCards: [],
    groupingMode: 'host',
    scopeFilter: 'active',
    viewport: { panX: 0, panY: 0, zoom: 1 },
    canUndoArrange: false,
    quickPeek: null,
    focusJumpRequest: null,
    onChangeGroupingMode: vi.fn(),
    onChangeScopeFilter: vi.fn(),
    onCommitViewport: vi.fn(),
    onCommitCardPosition: vi.fn(),
    onCommitHostColumnMove: vi.fn(),
    onArrange: vi.fn(),
    onUndoArrange: vi.fn(),
    onOpenQuickPeek: vi.fn(),
    onCloseQuickPeek: vi.fn(),
    onOpenFullConversation: vi.fn(),
    onSettleCard: vi.fn(),
    onTuckToTray: vi.fn(),
    onRestoreFromTray: vi.fn(),
    onCreateNote: vi.fn(),
    onUpdateNote: vi.fn(),
    onDeleteNote: vi.fn(),
    onCommitNotePosition: vi.fn(),
    onCloseCanvas: vi.fn(),
    onConsumeFocusJump: vi.fn(),
    ...overrides
  }
}
