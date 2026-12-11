// @vitest-environment happy-dom
import React from 'react'
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import type { BotItem } from '../../../../shared/bots/bot-items'
import type {
  MinimalSidebarBotGroup,
  MinimalSidebarDevice,
  MinimalSidebarProject,
  MinimalSidebarRow
} from './minimal-sidebar-types'

const confirmSpy = vi.fn<(...args: unknown[]) => Promise<boolean>>(() => Promise.resolve(true))
const setSshTargetLabelsSpy = vi.fn()
const openModalSpy = vi.fn()
const openSettingsTargetSpy = vi.fn()
const openSettingsPageSpy = vi.fn()
const readRuntimeHostStatusSnapshotsSpy = vi.fn(() => Promise.resolve())

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string, params?: Record<string, unknown>) =>
    params
      ? Object.entries(params).reduce(
          (text, [name, value]) => text.replaceAll(`{{${name}}}`, String(value)),
          fallback
        )
      : fallback
}))
vi.mock('@/lib/keyboard/useShortcutLabel', () => ({
  useShortcutLabel: () => 'Ctrl+K'
}))
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog:
    () =>
    (...args: unknown[]) =>
      confirmSpy(...args)
}))
vi.mock('@/store/index', () => ({
  useAppStore: {
    getState: () => ({
      sshTargetLabels: new Map<string, string>(),
      setSshTargetLabels: setSshTargetLabelsSpy,
      openModal: openModalSpy,
      openSettingsTarget: openSettingsTargetSpy,
      openSettingsPage: openSettingsPageSpy,
      readRuntimeHostStatusSnapshots: readRuntimeHostStatusSnapshotsSpy
    })
  }
}))

import { MinimalSidebarBottomDrawer } from './MinimalSidebarBottomDrawer'
import { MinimalSidebarBotGroupList, MinimalSidebarBotsView } from './MinimalSidebarBotsView'
import { MinimalSidebarHeader } from './MinimalSidebarHeader'
import { MinimalSidebarHiddenDevicesDialog } from './MinimalSidebarHiddenDevicesDialog'
import { ANIME_PIXEL_SPRITES } from './minimal-sidebar-pixel-sprites'
import { MinimalSidebarPixelAvatar, resolvePixelAvatarSpec } from './MinimalSidebarPixelAvatar'
import { MinimalSidebarProjectsView } from './MinimalSidebarProjectsView'
import { MinimalSidebarRowItem } from './MinimalSidebarRow'
import { readMinimalSidebarPrefs, resetMinimalSidebarPrefsForTest } from './minimal-sidebar-prefs'
import { useMinimalSidebarDeviceActions } from './use-minimal-sidebar-device-actions'

const NOOP_DEVICE_MENU = {
  hiddenDeviceCount: 0,
  onRenameDevice: vi.fn(),
  onResetDeviceAlias: vi.fn(),
  onToggleDeviceConnection: vi.fn(),
  onHideDevice: vi.fn(),
  onRemoveDevice: vi.fn(),
  onOpenHiddenDevices: vi.fn(),
  onOpenRemoteSettings: vi.fn()
}

const NOOP_PROJECT_MENU = {
  onNewProjectSession: vi.fn(),
  onNewProjectWorktree: vi.fn(),
  onOpenProjectDir: vi.fn(),
  onCopyText: vi.fn(),
  onCleanupEmptyBranch: vi.fn(),
  onRemoveProject: vi.fn()
}

const NOOP_SESSION_MENU = {
  onRenameSession: vi.fn(),
  onSettleRow: vi.fn(),
  onRestoreRow: vi.fn(),
  onTogglePinSession: vi.fn(),
  onCopyText: vi.fn(),
  onCloseSessionTab: vi.fn(),
  onDeleteSession: vi.fn(),
  onDeleteSessionBranch: vi.fn()
}

const NOOP_BOT_MENU = {
  onRenameBot: vi.fn(),
  onToggleBotPaused: vi.fn(),
  onMarkBotRead: vi.fn(),
  onCopyText: vi.fn(),
  onShareBot: vi.fn(),
  onOpenBotSettings: vi.fn()
}

const NOOP_BOT_CHAT_MENU = {
  onRenameSession: vi.fn(),
  onSettleRow: vi.fn(),
  onRestoreRow: vi.fn(),
  onDeleteSession: vi.fn(),
  onMarkHomeChatRead: vi.fn()
}

function makeRow(overrides: Partial<MinimalSidebarRow> & { id: string }): MinimalSidebarRow {
  return {
    kind: 'session',
    botKey: null,
    botId: null,
    botName: null,
    hostId: 'local',
    hostLabel: 'Local',
    title: overrides.id,
    summary: '',
    status: 'idle',
    unread: false,
    lastActivityAt: 10_000,
    repoName: 'orca',
    branch: 'main',
    path: '/repo',
    selected: false,
    target: {
      kind: 'session',
      worktreeId: 'repo::main',
      hostId: 'local',
      tabId: `tab-${overrides.id}`,
      paneKey: `chat:${overrides.id}`,
      sessionId: overrides.id,
      isStructuredChat: true
    },
    ...overrides
  }
}

function makeChat(chatId: string, origin: 'home' | 'side' = 'side'): BotChatTreeChat {
  return {
    chatId,
    title: chatId,
    origin,
    live: 'idle',
    lastActiveAt: 10_000,
    unread: false,
    closed: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0
  }
}

function makeBotGroup(
  id: string,
  name: string,
  overrides: {
    readonly active?: boolean
    readonly paused?: boolean
    readonly dotStatus?: MinimalSidebarBotGroup['dotStatus']
    readonly homeRow?: MinimalSidebarRow | null
    readonly topicRows?: readonly MinimalSidebarRow[]
  } = {}
): MinimalSidebarBotGroup {
  const paused = overrides.paused ?? false
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal bot fixture for UI interaction tests.
  const bot = { id, name, hostId: 'local', folderWorkspaceId: `fw-${id}`, paused } as unknown as Bot
  const botKey = botRefKey(bot)
  const homeRow = overrides.homeRow ?? null
  const topicRows = overrides.topicRows ?? []
  return {
    bot: {
      botKey,
      bot,
      name,
      hostId: 'local',
      hostLabel: 'Local',
      offline: false,
      paused,
      lastActivityAt: 10_000,
      sidebarIndex: 0,
      listedNeedsOwner: 0,
      fallbackStatus: overrides.dotStatus ?? 'idle',
      homeStatus: 'idle',
      fallbackUnread: false,
      active: overrides.active ?? false
    },
    homeRow,
    topicRows,
    rows: [...(homeRow ? [homeRow] : []), ...topicRows],
    counts: { failed: 0, needsYou: 0, doneUnread: 0, working: 0, urgent: 0 },
    dotStatus: overrides.dotStatus ?? 'idle',
    countTone: null,
    priority: 0,
    lastActivityAt: 10_000
  }
}

describe('MinimalSidebar v3 views, project tree, Bots micro-indent & device governance', () => {
  beforeEach(() => {
    window.localStorage.clear()
    resetMinimalSidebarPrefsForTest()
    confirmSpy.mockReset()
    confirmSpy.mockResolvedValue(true)
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('replaces Needs you with + create menu button and renders Directory Bot Fusion toggle in Sessions header (Q2/Q7)', () => {
    const searchRef = React.createRef<HTMLInputElement>()
    const onToggleFusion = vi.fn()
    render(
      <MinimalSidebarHeader
        view="status"
        fuseProjectBots={true}
        sessionUrgentCount={2}
        botCount={3}
        botUrgentCount={1}
        botUrgentTone="yellow"
        devices={[]}
        activeDevice="all"
        query=""
        searchInputRef={searchRef}
        onSelectView={vi.fn()}
        onToggleFuseProjectBots={onToggleFusion}
        onSelectDevice={vi.fn()}
        onQueryChange={vi.fn()}
        onOpenPalette={vi.fn()}
        onOpenAddProject={vi.fn()}
        onOpenNewWorkspace={vi.fn()}
        onOpenNewBot={vi.fn()}
        deviceMenuHandlers={NOOP_DEVICE_MENU}
      />
    )

    expect(screen.getByRole('tab', { name: /Sessions/ })).toBeTruthy()
    expect(screen.getByRole('tab', { name: /Bots/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Needs you' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Add project, workspace, or bot' })).toBeTruthy()

    const fusionBtn = document.querySelector<HTMLButtonElement>('[data-bot-fusion-toggle]')
    expect(fusionBtn).not.toBeNull()
    expect(fusionBtn?.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(fusionBtn!)
    expect(onToggleFusion).toHaveBeenCalledTimes(1)
  })

  it('renders two-level Project -> Session tree, machine badge only in All view, hover + per project, 16px fused bot avatar, and Settle/Restore actions (Q1/Q2/Q7/Q9)', () => {
    const doneRow = makeRow({
      id: 's-done',
      title: 'Finished PR',
      status: 'done_unread',
      settledState: 'viewed',
      branchBadge: 'v0-1',
      projectName: 'orca'
    })
    const fusedBotRow = makeRow({
      id: 'fused:orca:bot-1',
      kind: 'chat',
      isFusedBot: true,
      isHomeChat: true,
      botId: 'orca-cto',
      botName: 'Orca CTO',
      title: 'Orca CTO · Home chat',
      status: 'working',
      projectName: 'orca'
    })
    const settledRow = makeRow({
      id: 's-settled',
      title: 'Settled thread',
      status: 'idle',
      settledState: 'settled',
      projectName: 'orca'
    })
    const projects: MinimalSidebarProject[] = [
      {
        projectKey: 'repo:local\u0000orca',
        sourceKind: 'repo',
        name: 'orca',
        path: '/work/orca',
        hostId: 'local',
        hostLabel: 'Local',
        primaryWorktreeId: 'repo::main',
        emptyChildWorktrees: [],
        sessions: [fusedBotRow, doneRow],
        highestStatus: 'working',
        counts: { needsYou: 0, failed: 0, working: 1, doneUnread: 1, urgent: 1 },
        lastActivityAt: 10_000
      },
      {
        projectKey: 'folder:runtime:sih\u0000dm',
        sourceKind: 'folder',
        name: 'dm',
        path: 'D:\\dm',
        hostId: 'runtime:sih',
        hostLabel: 'SIH-D-2114',
        primaryWorktreeId: 'folder:dm',
        emptyChildWorktrees: [],
        sessions: [],
        highestStatus: 'idle',
        counts: { needsYou: 0, failed: 0, working: 0, doneUnread: 0, urgent: 0 },
        lastActivityAt: 5_000
      }
    ]
    const onNewProjectSession = vi.fn()
    const onSelectRow = vi.fn()
    const onSettleRow = vi.fn()
    const onRestoreRow = vi.fn()

    const { rerender, container } = render(
      <div>
        <MinimalSidebarProjectsView
          projects={projects}
          showMachineBadge={true}
          collapsedProjectKeys={{}}
          query=""
          now={20_000}
          onToggleProject={vi.fn()}
          onNewProjectSession={onNewProjectSession}
          onSelectRow={onSelectRow}
          onSettleRow={onSettleRow}
          onHoverStart={vi.fn()}
          onHoverEnd={vi.fn()}
          projectMenuHandlers={NOOP_PROJECT_MENU}
          sessionMenuHandlers={NOOP_SESSION_MENU}
          botChatMenuHandlers={NOOP_BOT_CHAT_MENU}
        />
        <MinimalSidebarBottomDrawer
          title="Settled"
          count={1}
          open={true}
          icon={<span>icon</span>}
          emptyText="No settled sessions"
          onToggle={vi.fn()}
          onScroll={vi.fn()}
          onMouseLeave={vi.fn()}
        >
          <MinimalSidebarRowItem
            row={settledRow}
            query=""
            now={20_000}
            trailingTag="orca"
            action="restore"
            onSelect={onSelectRow}
            onRestore={onRestoreRow}
            onHoverStart={vi.fn()}
            onHoverEnd={vi.fn()}
          />
        </MinimalSidebarBottomDrawer>
      </div>
    )

    // Machine badges shown in All view (`showMachineBadge=true`).
    expect(container.querySelectorAll('[data-project-host-badge]')).toHaveLength(2)
    expect(screen.getByText('SIH-D-2114')).toBeTruthy()
    expect(screen.getByText('v0-1')).toBeTruthy()

    // Fused Bot row displays 16x16 pixel avatar.
    const fusedAvatar = container.querySelector('[data-fused-bot-avatar="orca-cto"] svg')
    expect(fusedAvatar?.getAttribute('width')).toBe('16')
    expect(fusedAvatar?.getAttribute('height')).toBe('16')

    // Project hover '+' directly creates a chat in 0-session remote folder `dm`.
    fireEvent.click(screen.getByRole('button', { name: 'New chat in dm' }))
    expect(onNewProjectSession).toHaveBeenCalledWith(projects[1])

    // Only the settleable session gets a Settle button (working fused bot Home chat does NOT).
    const settleButtons = screen.getAllByRole('button', { name: 'Settle' })
    expect(settleButtons).toHaveLength(1)
    fireEvent.click(settleButtons[0]!)
    expect(onSettleRow).toHaveBeenCalledWith(doneRow)
    expect(onSelectRow).not.toHaveBeenCalled()

    // Settled drawer row supports Move back without triggering select.
    const drawer = screen.getByRole('region', { name: 'Settled' })
    fireEvent.click(within(drawer).getByRole('button', { name: 'Move back' }))
    expect(onRestoreRow).toHaveBeenCalledWith(settledRow)
    expect(onSelectRow).not.toHaveBeenCalled()

    // Single-device view hides trailing machine badges.
    rerender(
      <MinimalSidebarProjectsView
        projects={projects}
        showMachineBadge={false}
        collapsedProjectKeys={{}}
        query=""
        now={20_000}
        onToggleProject={vi.fn()}
        onNewProjectSession={onNewProjectSession}
        onSelectRow={onSelectRow}
        onSettleRow={onSettleRow}
        onHoverStart={vi.fn()}
        onHoverEnd={vi.fn()}
        projectMenuHandlers={NOOP_PROJECT_MENU}
        sessionMenuHandlers={NOOP_SESSION_MENU}
        botChatMenuHandlers={NOOP_BOT_CHAT_MENU}
      />
    )
    expect(container.querySelectorAll('[data-project-host-badge]')).toHaveLength(0)
  })

  it('renders Home Chat first and Topic Chats inside indented guide container with attributed item badge (Invariant 4)', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal BotItem fixture.
    const attributed = { uid: 'u1', number: 12, status: 'needs_you' } as unknown as BotItem
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Bot fixture for Bots view indent test.
    const bot = {
      id: 'bot-a',
      name: 'Alpha Bot',
      hostId: 'local',
      folderWorkspaceId: 'fw-a'
    } as unknown as Bot
    const homeRow = makeRow({
      id: 'chat:a:home',
      kind: 'chat',
      isHomeChat: true,
      title: 'Home chat',
      target: { kind: 'chat', bot, chat: makeChat('home', 'home') }
    })
    const topicRow = makeRow({
      id: 'chat:a:topic-1',
      kind: 'chat',
      isTopicChat: true,
      title: 'Release audit',
      status: 'done_unread',
      attributedItems: [
        {
          uid: 'u1',
          number: 12,
          title: 'Sign off',
          itemStatus: 'needs_you',
          status: 'needs_you',
          summary: '',
          unread: true,
          lastActivityAt: 10_000,
          item: attributed
        }
      ],
      target: { kind: 'chat', bot, chat: makeChat('topic-1', 'side') }
    })
    const expandedBot = makeBotGroup('bot-a', 'Alpha Bot', {
      active: true,
      dotStatus: 'working',
      homeRow,
      topicRows: [topicRow]
    })
    const pausedBot = makeBotGroup('bot-c', 'Gamma Bot', { paused: true })
    const onToggleBot = vi.fn()
    const onSelectBot = vi.fn()

    const { container } = render(
      <div>
        <MinimalSidebarBotsView
          groups={[expandedBot]}
          expandedBotKeys={new Set([expandedBot.bot.botKey])}
          query=""
          now={70_000}
          onToggleBot={onToggleBot}
          onSelectBot={onSelectBot}
          onSelectRow={vi.fn()}
          onSettleRow={vi.fn()}
          onHoverStart={vi.fn()}
          onHoverEnd={vi.fn()}
          botMenuHandlers={NOOP_BOT_MENU}
          botChatMenuHandlers={NOOP_BOT_CHAT_MENU}
        />
        <MinimalSidebarBottomDrawer
          title="Inactive bots"
          count={1}
          open={true}
          icon={<span>icon</span>}
          emptyText="No inactive bots"
          onToggle={vi.fn()}
          onScroll={vi.fn()}
          onMouseLeave={vi.fn()}
        >
          <MinimalSidebarBotGroupList
            groups={[pausedBot]}
            variant="inactive"
            expandedBotKeys={new Set()}
            query=""
            now={70_000}
            onToggleBot={onToggleBot}
            onSelectBot={onSelectBot}
            onSelectRow={vi.fn()}
            onHoverStart={vi.fn()}
            onHoverEnd={vi.fn()}
            botMenuHandlers={NOOP_BOT_MENU}
            botChatMenuHandlers={NOOP_BOT_CHAT_MENU}
          />
        </MinimalSidebarBottomDrawer>
      </div>
    )

    // Home Chat rendered directly under bot-conversations; Topic Chat rendered inside indented `.orca-ms-bot-topics[data-bot-topic-indent]`.
    const convContainer = container.querySelector('[data-bot-conversations]')!
    const homeEl = convContainer.querySelector<HTMLElement>('[data-bot-home-row]')!
    const topicIndentEl = convContainer.querySelector<HTMLElement>('[data-bot-topic-indent]')!
    expect(homeEl).not.toBeNull()
    expect(topicIndentEl).not.toBeNull()
    expect(
      homeEl.compareDocumentPosition(topicIndentEl) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(within(topicIndentEl).getByText('Release audit')).toBeTruthy()
    expect(topicIndentEl.querySelector('[data-attributed-items="1"]')).not.toBeNull()

    // Live Home Chat never gets a Settle button; Topic Chat does.
    expect(within(homeEl).queryByRole('button', { name: 'Settle' })).toBeNull()
    expect(within(topicIndentEl).getByRole('button', { name: 'Settle' })).toBeTruthy()

    // Pixel avatar integrity.
    expect(ANIME_PIXEL_SPRITES).toHaveLength(10)
    expect(resolvePixelAvatarSpec('orca-cto-bot')).toEqual(resolvePixelAvatarSpec('orca-cto-bot'))
    const { container: avContainer } = render(
      <MinimalSidebarPixelAvatar botId="orca-cto-bot" size={16} />
    )
    expect(avContainer.querySelector('svg')?.getAttribute('width')).toBe('16')
  })

  it('governs local/paired aliases vs native SSH rename/delete with confirmation gates and Hidden Devices dialog (Invariant 5)', async () => {
    const updateTargetSpy = vi.fn(() => Promise.resolve())
    const checkRemoveTargetSpy = vi.fn(() => Promise.resolve())
    const removeTargetSpy = vi.fn(() => Promise.resolve())
    const runtimeRemoveSpy = vi.fn(() => Promise.resolve())
    const runtimeConnectSpy = vi.fn(() => Promise.resolve())

    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        ssh: {
          updateTarget: updateTargetSpy,
          checkRemoveTarget: checkRemoveTargetSpy,
          removeTarget: removeTargetSpy,
          connect: vi.fn(() => Promise.resolve()),
          disconnect: vi.fn(() => Promise.resolve())
        },
        runtimeEnvironments: {
          connect: runtimeConnectSpy,
          disconnect: vi.fn(() => Promise.resolve()),
          remove: runtimeRemoveSpy
        }
      }
    })

    const onOpenSshRemoveDialog = vi.fn()
    const onOpenManagedSshRemoveDialog = vi.fn()
    const promptRename = vi.fn<(_t: string, _l: string, _c: string) => Promise<string | null>>()
    const { result } = renderHook(() =>
      useMinimalSidebarDeviceActions({
        hidePeekImmediate: vi.fn(),
        onOpenNewBotDialog: vi.fn(),
        onOpenHiddenDevicesDialog: vi.fn(),
        onOpenSshRemoveDialog,
        onOpenManagedSshRemoveDialog,
        promptRename
      })
    )

    const localDev: MinimalSidebarDevice = {
      id: 'local',
      kind: 'local',
      label: 'Local',
      defaultLabel: 'Local',
      fullName: 'Local',
      hasAlias: false,
      online: true,
      counts: { needsYou: 0, failed: 0, working: 0, doneUnread: 0, urgent: 0 },
      urgentCount: 0,
      dotTone: 'online',
      countTone: null
    }
    const sshDev: MinimalSidebarDevice = {
      ...localDev,
      id: 'ssh:git-kk',
      kind: 'ssh',
      label: 'git-kk.r',
      defaultLabel: 'git-kk.r',
      fullName: 'git-kk.r',
      online: false,
      sshTargetId: 'git-kk'
    }
    const runtimeDev: MinimalSidebarDevice = {
      ...localDev,
      id: 'runtime:env-1',
      kind: 'runtime',
      label: 'Mac Mini',
      defaultLabel: 'Mac Mini',
      fullName: 'Mac Mini',
      online: false,
      runtimeEnvironmentId: 'env-1'
    }

    // 1. Local device rename writes local alias (does NOT touch SSH API).
    promptRename.mockResolvedValueOnce('SIH-D-2114')
    await act(async () => {
      await result.current.handleRenameDevice(localDev)
    })
    expect(readMinimalSidebarPrefs().deviceAliases.local).toBe('SIH-D-2114')
    expect(updateTargetSpy).not.toHaveBeenCalled()

    // 2. SSH device rename calls native `window.api.ssh.updateTarget`.
    promptRename.mockResolvedValueOnce('Git Mirror')
    await act(async () => {
      await result.current.handleRenameDevice(sshDev)
    })
    expect(updateTargetSpy).toHaveBeenCalledWith({
      id: 'git-kk',
      updates: { label: 'Git Mirror' }
    })

    // 3. SSH delete cancels cleanly when confirmation returns false (destructive gate).
    confirmSpy.mockResolvedValueOnce(false)
    await act(async () => {
      await result.current.handleRemoveDevice(sshDev)
    })
    expect(checkRemoveTargetSpy).toHaveBeenCalledWith({ id: 'git-kk' })
    expect(removeTargetSpy).not.toHaveBeenCalled()

    // 4. SSH delete executes after checkRemoveTarget + confirmation true.
    confirmSpy.mockResolvedValueOnce(true)
    await act(async () => {
      await result.current.handleRemoveDevice(sshDev)
    })
    expect(removeTargetSpy).toHaveBeenCalledWith({ id: 'git-kk' })

    // 5. Paired device unpair requires confirmation before calling runtimeEnvironments.remove.
    confirmSpy.mockResolvedValueOnce(true)
    await act(async () => {
      await result.current.handleRemoveDevice(runtimeDev)
    })
    expect(runtimeRemoveSpy).toHaveBeenCalledWith({ selector: 'env-1' })

    // 6. Hidden devices dialog lists auto-hidden SSH target and restores on Show click.
    const onUnhide = vi.fn()
    render(
      <MinimalSidebarHiddenDevicesDialog
        open={true}
        hiddenDevices={[
          {
            id: 'ssh:git-kk',
            kind: 'ssh',
            label: 'git-kk.r',
            defaultLabel: 'git-kk.r',
            fullName: 'git-kk.r',
            hasAlias: false,
            online: false,
            sshTargetId: 'git-kk',
            hiddenReason: 'auto-ssh-config'
          }
        ]}
        onOpenChange={vi.fn()}
        onUnhideDevice={onUnhide}
        onOpenRemoteSettings={vi.fn()}
      />
    )
    expect(screen.getByText('git-kk.r')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    expect(onUnhide).toHaveBeenCalledWith('ssh:git-kk')
  })
})
