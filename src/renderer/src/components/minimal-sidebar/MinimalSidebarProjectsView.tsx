import React from 'react'
import { ChevronRight, Plus } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  MinimalSidebarProjectContextMenu,
  type MinimalSidebarProjectMenuHandlers
} from './MinimalSidebarContextMenus'
import {
  MinimalSidebarConversationList,
  MinimalSidebarFallbackGroup,
  type MinimalSidebarConversationProps
} from './MinimalSidebarConversations'
import { MinimalSidebarDragItem, MinimalSidebarSortGroup } from './MinimalSidebarDrag'
import { HighlightedText, statusDotClassName } from './MinimalSidebarRow'
import { isMinimalSidebarHomeChat } from './minimal-sidebar-row-classification'
import type { MinimalSidebarProject, MinimalSidebarRow } from './minimal-sidebar-types'

export const MinimalSidebarProjectsView = React.memo(function MinimalSidebarProjectsView({
  projects,
  unboundBotSessions,
  unboundBotsOpen,
  showMachineBadge,
  collapsedProjectKeys,
  onToggleProject,
  onToggleUnboundBots,
  onNewProjectSession,
  projectMenuHandlers,
  rowProps
}: {
  projects: readonly MinimalSidebarProject[]
  unboundBotSessions: readonly MinimalSidebarRow[]
  unboundBotsOpen: boolean
  showMachineBadge: boolean
  collapsedProjectKeys: Readonly<Record<string, boolean>>
  onToggleProject: (projectKey: string) => void
  onToggleUnboundBots: () => void
  onNewProjectSession: (project: MinimalSidebarProject) => void
  projectMenuHandlers: MinimalSidebarProjectMenuHandlers
  rowProps: MinimalSidebarConversationProps
}): React.JSX.Element {
  const t = useTranslate()
  const { query } = rowProps
  const hasQuery = query.trim().length > 0

  if (projects.length === 0 && unboundBotSessions.length === 0) {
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
      <MinimalSidebarSortGroup
        group={{ list: 'projects' }}
        visibleKeys={projects.map((project) => project.projectKey)}
      >
        {projects.map((project) => {
          const isCollapsed = !hasQuery && collapsedProjectKeys[project.projectKey] === true
          const hasSessions = project.sessions.length > 0
          const hasStatus = project.highestStatus !== 'idle'
          const newSessionLabel = t('minimalSidebar.newSessionInProject', 'New chat in {{name}}', {
            name: project.name
          })

          return (
            <MinimalSidebarDragItem
              key={project.projectKey}
              itemKey={project.projectKey}
              label={project.name}
            >
              {(handle) => (
                <div className="orca-ms-proj-group" data-project-key={project.projectKey}>
                  <MinimalSidebarProjectContextMenu
                    project={project}
                    handlers={projectMenuHandlers}
                  >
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
                        <span aria-hidden="true" className="orca-ms-proj-icon">
                          📁
                        </span>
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
                      {handle}
                    </div>
                  </MinimalSidebarProjectContextMenu>

                  {!isCollapsed && hasSessions ? (
                    <div className="orca-ms-proj-children">
                      <MinimalSidebarConversationList
                        {...rowProps}
                        group={{ list: 'sessionsByProject', groupKey: project.projectKey }}
                        rows={project.sessions}
                        trailingTag={(row) =>
                          row.isFusedBot && !isMinimalSidebarHomeChat(row)
                            ? (row.botName ?? undefined)
                            : undefined
                        }
                      />
                    </div>
                  ) : null}
                </div>
              )}
            </MinimalSidebarDragItem>
          )
        })}
      </MinimalSidebarSortGroup>
      <MinimalSidebarFallbackGroup
        {...rowProps}
        section="unboundBotSessions"
        rows={unboundBotSessions}
        open={unboundBotsOpen}
        onToggle={onToggleUnboundBots}
      />
    </div>
  )
})
