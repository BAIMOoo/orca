import React from 'react'
import { ChevronRight, Folder, FolderGit2, Plus } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  MinimalSidebarBotChatContextMenu,
  type MinimalSidebarBotChatMenuHandlers
} from './MinimalSidebarBotMenus'
import {
  MinimalSidebarProjectContextMenu,
  MinimalSidebarSessionContextMenu,
  type MinimalSidebarProjectMenuHandlers,
  type MinimalSidebarSessionMenuHandlers
} from './MinimalSidebarContextMenus'
import { HighlightedText, MinimalSidebarRowItem, statusDotClassName } from './MinimalSidebarRow'
import type { MinimalSidebarProject, MinimalSidebarRow } from './minimal-sidebar-types'

export const MinimalSidebarProjectsView = React.memo(function MinimalSidebarProjectsView({
  projects,
  showMachineBadge,
  collapsedProjectKeys,
  query,
  now,
  onToggleProject,
  onNewProjectSession,
  onSelectRow,
  onSettleRow,
  onHoverStart,
  onHoverEnd,
  pinnedPeekRowId,
  onInspectAttributedItems,
  projectMenuHandlers,
  sessionMenuHandlers,
  botChatMenuHandlers
}: {
  projects: readonly MinimalSidebarProject[]
  showMachineBadge: boolean
  collapsedProjectKeys: Readonly<Record<string, boolean>>
  query: string
  now: number
  onToggleProject: (projectKey: string) => void
  onNewProjectSession: (project: MinimalSidebarProject) => void
  onSelectRow: (row: MinimalSidebarRow) => void
  onSettleRow: (row: MinimalSidebarRow) => void
  onHoverStart: (row: MinimalSidebarRow, element: HTMLElement) => void
  onHoverEnd: () => void
  pinnedPeekRowId?: string | null
  onInspectAttributedItems?: (
    row: MinimalSidebarRow,
    rowElement: HTMLElement,
    triggerElement: HTMLElement
  ) => void
  projectMenuHandlers: MinimalSidebarProjectMenuHandlers
  sessionMenuHandlers: MinimalSidebarSessionMenuHandlers
  botChatMenuHandlers: MinimalSidebarBotChatMenuHandlers
}): React.JSX.Element {
  const t = useTranslate()
  const hasQuery = query.trim().length > 0

  if (projects.length === 0) {
    return (
      <div className="orca-ms-empty">
        {hasQuery
          ? t('minimalSidebar.emptyProjectSearch', 'No matching projects or sessions')
          : t('minimalSidebar.emptyProjects', 'No projects on this device yet')}
      </div>
    )
  }

  return (
    <div className="orca-ms-proj-tree" data-project-tree="">
      {projects.map((project) => {
        const isCollapsed = !hasQuery && collapsedProjectKeys[project.projectKey] === true
        const hasSessions = project.sessions.length > 0
        const hasStatus = project.highestStatus !== 'idle'
        const newSessionLabel = t('minimalSidebar.newSessionInProject', 'New chat in {{name}}', {
          name: project.name
        })

        return (
          <div
            key={project.projectKey}
            className="orca-ms-proj-group"
            data-project-key={project.projectKey}
          >
            <MinimalSidebarProjectContextMenu project={project} handlers={projectMenuHandlers}>
              <div
                className={cn(
                  'orca-ms-proj-row',
                  project.counts.urgent > 0 && 'is-urgent',
                  !hasSessions && 'is-empty-project'
                )}
              >
                <button
                  type="button"
                  className="orca-ms-proj-main"
                  aria-expanded={!isCollapsed}
                  onClick={() => onToggleProject(project.projectKey)}
                >
                  <ChevronRight
                    aria-hidden="true"
                    className={cn('orca-ms-chev', !isCollapsed && 'is-open')}
                  />
                  {project.sourceKind === 'repo' ? (
                    <FolderGit2 aria-hidden="true" className="orca-ms-proj-icon size-3.5" />
                  ) : (
                    <Folder aria-hidden="true" className="orca-ms-proj-icon size-3.5" />
                  )}
                  <span className="orca-ms-proj-name">
                    <HighlightedText text={project.name} query={query} />
                  </span>
                  {showMachineBadge ? (
                    <span
                      className="orca-ms-proj-host"
                      data-project-host-badge=""
                      title={project.hostLabel}
                    >
                      {project.hostLabel}
                    </span>
                  ) : null}
                  {isCollapsed && hasStatus ? (
                    <span
                      aria-hidden="true"
                      className={cn('orca-ms-dot', statusDotClassName(project.highestStatus))}
                    />
                  ) : null}
                </button>

                <button
                  type="button"
                  className="orca-ms-proj-plus"
                  aria-label={newSessionLabel}
                  title={newSessionLabel}
                  data-project-new-session={project.projectKey}
                  onClick={(event) => {
                    event.stopPropagation()
                    onNewProjectSession(project)
                  }}
                >
                  <Plus aria-hidden="true" className="size-3.5" />
                </button>
              </div>
            </MinimalSidebarProjectContextMenu>

            {!isCollapsed && hasSessions ? (
              <div className="orca-ms-proj-children">
                {project.sessions.map((row) =>
                  row.isFusedBot ? (
                    <MinimalSidebarBotChatContextMenu
                      key={row.id}
                      row={row}
                      handlers={botChatMenuHandlers}
                    >
                      <div className="orca-ms-ctx-target">
                        <MinimalSidebarRowItem
                          row={row}
                          query={query}
                          now={now}
                          action={row.isHomeChat || row.kind === 'bot_home' ? undefined : 'settle'}
                          pinnedPeekRowId={pinnedPeekRowId}
                          onSelect={onSelectRow}
                          onSettle={onSettleRow}
                          onHoverStart={onHoverStart}
                          onHoverEnd={onHoverEnd}
                          onInspectAttributedItems={onInspectAttributedItems}
                        />
                      </div>
                    </MinimalSidebarBotChatContextMenu>
                  ) : (
                    <MinimalSidebarSessionContextMenu
                      key={row.id}
                      row={row}
                      handlers={sessionMenuHandlers}
                    >
                      <div className="orca-ms-ctx-target">
                        <MinimalSidebarRowItem
                          row={row}
                          query={query}
                          now={now}
                          action="settle"
                          pinnedPeekRowId={pinnedPeekRowId}
                          onSelect={onSelectRow}
                          onSettle={onSettleRow}
                          onHoverStart={onHoverStart}
                          onHoverEnd={onHoverEnd}
                          onInspectAttributedItems={onInspectAttributedItems}
                        />
                      </div>
                    </MinimalSidebarSessionContextMenu>
                  )
                )}
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
})
