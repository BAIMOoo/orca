import { useMinimalSidebarProjectActions } from './use-minimal-sidebar-project-actions'
import { useMinimalSidebarSessionActions } from './use-minimal-sidebar-session-actions'

export function useMinimalSidebarEntityActions(input: {
  readonly onMarkSessionDeleted: (sessionKey: string) => void
  readonly promptRename: (
    title: string,
    label: string,
    currentValue: string
  ) => Promise<string | null>
}) {
  const projectActions = useMinimalSidebarProjectActions()
  const sessionActions = useMinimalSidebarSessionActions(input)
  return {
    ...projectActions,
    ...sessionActions
  }
}
