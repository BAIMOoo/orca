import React from 'react'
import { ChevronRight, Plus } from 'lucide-react'
import { MinimalSidebarCollapse } from './MinimalSidebarCollapse'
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
import {
  MinimalSidebarActiveSplitDropZone,
  MinimalSidebarDragItem,
  MinimalSidebarSortGroup
} from './MinimalSidebarDrag'
import { minimalSidebarDragBoundary } from './minimal-sidebar-drag-activator'
import { HighlightedText, statusDotClassName } from './MinimalSidebarRow'
import { isMinimalSidebarHomeChat } from './minimal-sidebar-row-classification'
import type { MinimalSidebarProject, MinimalSidebarRow } from './minimal-sidebar-types'

const NOOP_RATIO = (): void => {}

export const MinimalSidebarProjectsView = React.memo(function MinimalSidebarProjectsView({
  projects,
  unboundBotSessions,
  unboundBotsOpen,
  showMachineBadge,
  collapsedProjectKeys,
  onToggleProject,
  onToggleUnboundBots,
  onAutoExpandUnboundBots,
  onNewProjectSession,
  splitRatio,
  onSplitRatioChange = NOOP_RATIO,
  onSplitRatioReset,
  onScroll,
  onDragStateChange,
  onMouseLeave,
  footerSlot,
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
  onAutoExpandUnboundBots?: () => void
  onNewProjectSession: (project: MinimalSidebarProject) => void
  splitRatio?: number
  onSplitRatioChange?: (nextRatio: number) => void
  onSplitRatioReset?: () => void
  onScroll?: () => void
  onDragStateChange?: (dragging: boolean) => void
  onMouseLeave?: () => void
  footerSlot?: React.ReactNode
  projectMenuHandlers: MinimalSidebarProjectMenuHandlers
  rowProps: MinimalSidebarConversationProps
}): React.JSX.Element {
  const t = useTranslate()
  const { query } = rowProps
  const hasQuery = query.trim().length > 0
  const hasUpper = projects.length > 0
  const hasLower = unboundBotSessions.length > 0
  const splitAriaLabel = t(
    'minimalSidebar.resizeSessionsSplit',
    'Resize projects and General Bots panes'
  )

  if (!hasUpper && !hasLower) {
    return (
      <MinimalSidebarActiveSplitDropZone
        upper={
          <div className="orca-ms-empty">
            {hasQuery
              ? t('minimalSidebar.emptyProjectSearch', 'No matching projects or sessions')
              : t('minimalSidebar.emptyProjects', 'No projects on this device yet')}
          </div>
        }
        lower={null}
        hasUpper={false}
        hasLower={false}
        lowerOpen={false}
        ratio={splitRatio}
        onRatioChange={onSplitRatioChange}
        onRatioReset={onSplitRatioReset}
        onScroll={onScroll}
        onDragStateChange={onDragStateChange}
        onMouseLeave={onMouseLeave}
        footerSlot={footerSlot}
        ariaLabel={splitAriaLabel}
      />
    )
  }

  const upperPane = hasUpper ? (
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
              {(dragActivator) => (
                <div className="orca-ms-proj-group" data-project-key={project.projectKey}>
                  <MinimalSidebarProjectContextMenu
                    project={project}
                    handlers={projectMenuHandlers}
                  >
                    <div
                      className={cn(
                        'orca-ms-proj-row',
                        dragActivator && 'touch-manipulation',
                        project.counts.urgent > 0 && 'is-urgent',
                        !hasSessions && 'is-empty-project'
                      )}
                      {...dragActivator?.row}
                    >
                      <button
                        type="button"
                        {...dragActivator?.button}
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

                      <span className="orca-ms-row-actions">
                        <button
                          type="button"
                          {...minimalSidebarDragBoundary}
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
                      </span>
                    </div>
                  </MinimalSidebarProjectContextMenu>

                  <MinimalSidebarCollapse open={!isCollapsed && hasSessions} unmountOnExit>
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
                  </MinimalSidebarCollapse>
                </div>
              )}
            </MinimalSidebarDragItem>
          )
        })}
      </MinimalSidebarSortGroup>
    </div>
  ) : null

  const lowerPane = hasLower ? (
    <MinimalSidebarFallbackGroup
      {...rowProps}
      section="unboundBotSessions"
      rows={unboundBotSessions}
      open={unboundBotsOpen}
      onToggle={onToggleUnboundBots}
    />
  ) : null

  return (
    <MinimalSidebarActiveSplitDropZone
      upper={upperPane}
      lower={lowerPane}
      hasUpper={hasUpper}
      hasLower={hasLower}
      lowerOpen={unboundBotsOpen || hasQuery}
      ratio={splitRatio}
      onRatioChange={onSplitRatioChange}
      onRatioReset={onSplitRatioReset}
      onAutoExpandLower={onAutoExpandUnboundBots}
      onScroll={onScroll}
      onDragStateChange={onDragStateChange}
      onMouseLeave={onMouseLeave}
      footerSlot={footerSlot}
      ariaLabel={splitAriaLabel}
    />
  )
})
