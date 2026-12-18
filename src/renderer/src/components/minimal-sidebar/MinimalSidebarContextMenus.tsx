import React from 'react'
import {
  Archive,
  Check,
  Code2,
  FolderOpen,
  GitBranch,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X
} from 'lucide-react'
import { MarkUnreadIcon } from '@/components/icons/MarkUnreadIcon'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { CopyTabIdMenuItem } from '@/components/tab-bar/pane-actions/CopyTabIdMenuItem'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Worktree } from '../../../../shared/worktree/types'
import {
  MinimalSidebarContextMenuRoot,
  MinimalSidebarCopyMenuItem
} from './MinimalSidebarCopyMenuItem'
import {
  minimalSidebarRowToRegenerateSource,
  useStructuredChatRegenerateTitle
} from './minimal-sidebar-regenerate-title'
import { resolveMinimalSidebarCopyIds } from './minimal-sidebar-tab-reference'
import type { MinimalSidebarProject, MinimalSidebarRow } from './minimal-sidebar-types'

const getAppStoreState = () => useAppStore.getState()

export type MinimalSidebarProjectMenuHandlers = {
  readonly onNewProjectSession: (project: MinimalSidebarProject) => void
  readonly onNewProjectWorktree: (project: MinimalSidebarProject) => void
  readonly onOpenProjectDir: (
    project: MinimalSidebarProject,
    target: 'external-editor' | 'file-manager'
  ) => void
  readonly onCopyText: (value: string) => void
  readonly onCleanupEmptyBranch: (project: MinimalSidebarProject, worktree?: Worktree) => void
  readonly onRemoveProject: (project: MinimalSidebarProject) => void
}

export type MinimalSidebarSessionMenuHandlers = {
  readonly onRenameSession: (row: MinimalSidebarRow) => void
  readonly onRegenerateSessionTitle?: (row: MinimalSidebarRow) => void | Promise<unknown>
  readonly onMarkRowRead: (row: MinimalSidebarRow) => void
  readonly onMarkRowUnread: (row: MinimalSidebarRow) => void
  readonly onSettleRow: (row: MinimalSidebarRow) => void
  readonly onRestoreRow: (row: MinimalSidebarRow) => void
  readonly onTogglePinSession: (row: MinimalSidebarRow) => void
  readonly onCopyText: (value: string) => void
  readonly onCloseSessionTab: (row: MinimalSidebarRow) => void
  readonly onDeleteSession: (row: MinimalSidebarRow) => void
  readonly onDeleteSessionBranch: (row: MinimalSidebarRow) => void
}

export const MinimalSidebarProjectContextMenu = React.memo(
  function MinimalSidebarProjectContextMenu({
    project,
    handlers,
    children
  }: {
    project: MinimalSidebarProject
    handlers: MinimalSidebarProjectMenuHandlers
    children: React.ReactElement
  }): React.JSX.Element {
    const t = useTranslate()
    const emptyBranches = project.emptyChildWorktrees

    return (
      <MinimalSidebarContextMenuRoot>
        <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
        <ContextMenuContent className="w-56">
          <ContextMenuItem onSelect={() => handlers.onNewProjectSession(project)}>
            <Plus className="size-3.5" />
            {t('minimalSidebar.projectNewSession', 'New session')}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => handlers.onNewProjectWorktree(project)}>
            <GitBranch className="size-3.5" />
            {t('minimalSidebar.projectNewWorktree', 'New branch workspace…')}
          </ContextMenuItem>

          <ContextMenuSub>
            <ContextMenuSubTrigger>
              <FolderOpen className="size-3.5" />
              {t('minimalSidebar.projectOpenFolder', 'Open folder')}
            </ContextMenuSubTrigger>
            <ContextMenuSubContent className="w-48">
              <ContextMenuItem
                onSelect={() => handlers.onOpenProjectDir(project, 'external-editor')}
              >
                <Code2 className="size-3.5" />
                {t('minimalSidebar.openInEditor', 'Open in editor')}
              </ContextMenuItem>
              <ContextMenuItem onSelect={() => handlers.onOpenProjectDir(project, 'file-manager')}>
                <FolderOpen className="size-3.5" />
                {t('minimalSidebar.showInFileManager', 'Show in file manager')}
              </ContextMenuItem>
              <ContextMenuSeparator />
              <MinimalSidebarCopyMenuItem
                label={t('minimalSidebar.copyPath', 'Copy path')}
                onCopy={() => handlers.onCopyText(project.path)}
              />
            </ContextMenuSubContent>
          </ContextMenuSub>

          {emptyBranches.length === 1 ? (
            <ContextMenuItem
              onSelect={() => handlers.onCleanupEmptyBranch(project, emptyBranches[0])}
            >
              <Trash2 className="size-3.5" />
              {t('minimalSidebar.cleanupEmptyBranch', 'Clean up empty branch ({{branch}})…', {
                branch: emptyBranches[0]!.branch || emptyBranches[0]!.displayName
              })}
            </ContextMenuItem>
          ) : null}

          {emptyBranches.length > 1 ? (
            <ContextMenuSub>
              <ContextMenuSubTrigger>
                <Trash2 className="size-3.5" />
                {t('minimalSidebar.cleanupEmptyBranches', 'Clean up empty branches ({{count}})', {
                  count: emptyBranches.length
                })}
              </ContextMenuSubTrigger>
              <ContextMenuSubContent className="w-52">
                <ContextMenuItem onSelect={() => handlers.onCleanupEmptyBranch(project)}>
                  <Trash2 className="size-3.5" />
                  {t('minimalSidebar.cleanupAllEmptyBranches', 'Clean up all ({{count}})…', {
                    count: emptyBranches.length
                  })}
                </ContextMenuItem>
                <ContextMenuSeparator />
                {emptyBranches.map((wt) => (
                  <ContextMenuItem
                    key={wt.id}
                    onSelect={() => handlers.onCleanupEmptyBranch(project, wt)}
                  >
                    <GitBranch className="size-3.5" />
                    {wt.branch || wt.displayName}
                  </ContextMenuItem>
                ))}
              </ContextMenuSubContent>
            </ContextMenuSub>
          ) : null}

          <ContextMenuSeparator />
          <ContextMenuItem variant="destructive" onSelect={() => handlers.onRemoveProject(project)}>
            <Trash2 className="size-3.5" />
            {t('minimalSidebar.removeProject', 'Remove project…')}
          </ContextMenuItem>
        </ContextMenuContent>
      </MinimalSidebarContextMenuRoot>
    )
  }
)

/** Mounted only while the session context menu is open so closed rows never resolve live store tabs. */
function SessionMenuBody({
  row,
  settled,
  handlers
}: {
  row: MinimalSidebarRow
  settled: boolean
  handlers: MinimalSidebarSessionMenuHandlers
}): React.JSX.Element {
  const t = useTranslate()
  const isOpenSession = row.target.kind === 'session'
  const isSettled = settled || row.settledState === 'settled' || row.kind === 'closed_session'
  const canMarkRead = !isSettled && Boolean(row.canMarkRead)
  const canMarkUnread = !isSettled && Boolean(row.canMarkUnread)
  const canSettle = !isSettled && row.status !== 'needs_you' && row.status !== 'working'
  const childWorktree =
    row.target.kind === 'session' &&
    parseWorkspaceKey(row.target.worktreeId)?.type !== 'folder' &&
    row.target.worktree &&
    !row.target.worktree.isMainWorktree
      ? row.target.worktree
      : null
  const { tabReference, sessionId } = resolveMinimalSidebarCopyIds(row, getAppStoreState())
  const regenerateTitle = useStructuredChatRegenerateTitle(minimalSidebarRowToRegenerateSource(row))

  return (
    <>
      {isOpenSession ? (
        <ContextMenuItem onSelect={() => handlers.onRenameSession(row)}>
          <Pencil className="size-3.5" />
          {t('minimalSidebar.rename', 'Rename…')}
        </ContextMenuItem>
      ) : null}

      {regenerateTitle.visible ? (
        <ContextMenuItem
          disabled={regenerateTitle.disabled}
          onSelect={() =>
            void (handlers.onRegenerateSessionTitle
              ? handlers.onRegenerateSessionTitle(row)
              : regenerateTitle.regenerate())
          }
        >
          <RefreshCw className="size-3.5" />
          {regenerateTitle.regenerating
            ? t('minimalSidebar.regeneratingTitle', 'Regenerating title…')
            : t('minimalSidebar.regenerateTitle', 'Regenerate title')}
        </ContextMenuItem>
      ) : null}

      {canMarkRead ? (
        <ContextMenuItem onSelect={() => handlers.onMarkRowRead(row)}>
          <Check className="size-3.5" />
          {t('minimalSidebar.markRead', 'Mark as read')}
        </ContextMenuItem>
      ) : null}

      {canMarkUnread ? (
        <ContextMenuItem onSelect={() => handlers.onMarkRowUnread(row)}>
          <MarkUnreadIcon className="size-3.5" />
          {t('minimalSidebar.markUnread', 'Mark as unread')}
        </ContextMenuItem>
      ) : null}

      {isSettled ? (
        <ContextMenuItem onSelect={() => handlers.onRestoreRow(row)}>
          <RotateCcw className="size-3.5" />
          {t('minimalSidebar.moveBackToMainList', 'Move back to main list')}
        </ContextMenuItem>
      ) : canSettle ? (
        <ContextMenuItem onSelect={() => handlers.onSettleRow(row)}>
          <Archive className="size-3.5" />
          {t('minimalSidebar.settleRow', 'Settle')}
        </ContextMenuItem>
      ) : null}

      {isOpenSession ? (
        <ContextMenuItem onSelect={() => handlers.onTogglePinSession(row)}>
          {row.isPinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
          {row.isPinned
            ? t('minimalSidebar.unpinSession', 'Unpin')
            : t('minimalSidebar.pinSession', 'Pin')}
        </ContextMenuItem>
      ) : null}

      {tabReference ? <CopyTabIdMenuItem menuKind="context" reference={tabReference} /> : null}

      {sessionId ? (
        <MinimalSidebarCopyMenuItem
          label={t('minimalSidebar.copySessionId', 'Copy session ID')}
          onCopy={() => handlers.onCopyText(sessionId)}
        />
      ) : null}

      {isOpenSession ? (
        <ContextMenuItem onSelect={() => handlers.onCloseSessionTab(row)}>
          <X className="size-3.5" />
          {t('minimalSidebar.closeTab', 'Close tab')}
        </ContextMenuItem>
      ) : null}

      <ContextMenuSeparator />
      <ContextMenuItem variant="destructive" onSelect={() => handlers.onDeleteSession(row)}>
        <Trash2 className="size-3.5" />
        {t('minimalSidebar.deleteSessionPermanently', 'Delete session…')}
      </ContextMenuItem>

      {childWorktree ? (
        <ContextMenuItem variant="destructive" onSelect={() => handlers.onDeleteSessionBranch(row)}>
          <GitBranch className="size-3.5" />
          {t('minimalSidebar.deleteSessionBranch', 'Delete branch {{branch}}…', {
            branch: row.branchBadge || childWorktree.branch || childWorktree.displayName
          })}
        </ContextMenuItem>
      ) : null}
    </>
  )
}

export const MinimalSidebarSessionContextMenu = React.memo(
  function MinimalSidebarSessionContextMenu({
    row,
    settled = false,
    handlers,
    children
  }: {
    row: MinimalSidebarRow
    settled?: boolean
    handlers: MinimalSidebarSessionMenuHandlers
    children: React.ReactElement
  }): React.JSX.Element {
    return (
      <MinimalSidebarContextMenuRoot>
        <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
        <ContextMenuContent className="w-56">
          <SessionMenuBody row={row} settled={settled} handlers={handlers} />
        </ContextMenuContent>
      </MinimalSidebarContextMenuRoot>
    )
  }
)
