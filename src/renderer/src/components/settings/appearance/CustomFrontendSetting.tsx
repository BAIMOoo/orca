import type React from 'react'
import { useEffect, useRef, useState } from 'react'
import { AlertCircle, AlertTriangle, FolderOpen, Loader2, RefreshCw, RotateCcw } from 'lucide-react'
import type {
  CustomFrontendActionResult,
  CustomFrontendErrorCode,
  CustomFrontendMode,
  CustomFrontendPublicState
} from '../../../../../preload/api/app-api'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import {
  CUSTOM_FRONTEND_SETTING_ID,
  getCustomFrontendEntries,
  recordCustomFrontendSupport
} from './appearance-search'

type PendingAction = 'choose' | 'reload' | 'restore'
type DisplayErrorCode = CustomFrontendErrorCode | 'unknown'
const ACTION_BTN_CLASS =
  'h-auto min-h-8 min-w-0 max-w-full shrink text-left whitespace-normal break-words [overflow-wrap:anywhere]'

function getModeBadge(
  mode: CustomFrontendMode,
  t: Translate
): { variant: 'compactMuted' | 'success' | 'warning'; label: string } {
  switch (mode) {
    case 'custom':
      return {
        variant: 'success',
        label: t('settings.appearance.customFrontend.status.custom', 'Custom')
      }
    case 'unavailable':
      return {
        variant: 'warning',
        label: t('settings.appearance.customFrontend.status.unavailable', 'Unavailable')
      }
    case 'disabled-by-policy':
      return {
        variant: 'compactMuted',
        label: t('settings.appearance.customFrontend.status.disabledByPolicy', 'Disabled by policy')
      }
    case 'disabled-by-safe-mode':
      return {
        variant: 'warning',
        label: t('settings.appearance.customFrontend.status.disabledBySafeMode', 'Safe mode')
      }
    case 'bundled':
      return {
        variant: 'compactMuted',
        label: t('settings.appearance.customFrontend.status.bundled', 'Built-in')
      }
  }
}

function NoticeBanner({
  tone,
  children
}: {
  tone: 'warning' | 'muted' | 'error'
  children: React.ReactNode
}) {
  if (tone === 'muted') {
    return (
      <div className="min-w-0 max-w-full rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground break-words [overflow-wrap:anywhere]">
        {children}
      </div>
    )
  }
  const isError = tone === 'error'
  const Icon = isError ? AlertCircle : AlertTriangle
  return (
    <div
      role={isError ? 'alert' : undefined}
      className={
        isError
          ? 'flex min-w-0 max-w-full items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-[color-mix(in_srgb,var(--destructive)_75%,var(--foreground))]'
          : 'flex min-w-0 max-w-full items-start gap-2 rounded-md border border-status-warning-border bg-status-warning-background px-3 py-2 text-xs text-status-warning-text'
      }
    >
      <Icon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      <p className="min-w-0 flex-1 select-text break-words [overflow-wrap:anywhere]">{children}</p>
    </div>
  )
}

function ActionIcon({ pending, Icon }: { pending: boolean; Icon: typeof FolderOpen }) {
  return pending ? (
    <Loader2 aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" />
  ) : (
    <Icon aria-hidden="true" className="size-3.5" />
  )
}

function getErrorMessage(code: DisplayErrorCode, t: Translate): string {
  switch (code) {
    case 'invalid_directory':
      return t(
        'settings.appearance.customFrontend.errors.invalid_directory',
        'The selected path is not a valid local build folder.'
      )
    case 'missing_index_html':
      return t(
        'settings.appearance.customFrontend.errors.missing_index_html',
        'The selected folder does not contain a regular index.html file.'
      )
    case 'untrusted_location':
      return t(
        'settings.appearance.customFrontend.errors.untrusted_location',
        'Network paths, UNC shares, WSL shares, and remote locations are not allowed. Choose a local folder on this computer.'
      )
    case 'realpath_changed':
      return t(
        'settings.appearance.customFrontend.errors.realpath_changed',
        "The approved folder's resolved path changed (for example, a symlink or junction target changed). Re-approve a folder to continue."
      )
    case 'persistence_failed':
      return t(
        'settings.appearance.customFrontend.errors.persistence_failed',
        'Could not save custom frontend preferences to disk. Check permissions or launch with --disable-custom-frontend if needed.'
      )
    case 'load_failed':
      return t(
        'settings.appearance.customFrontend.errors.load_failed',
        'Failed to load the custom frontend. Check the build output or restore the built-in interface.'
      )
    case 'boot_timeout':
      return t(
        'settings.appearance.customFrontend.errors.boot_timeout',
        'The custom frontend did not report ready in time. Fix the build output or restore the built-in interface.'
      )
    case 'managed_disabled':
      return t(
        'settings.appearance.customFrontend.errors.managed_disabled',
        'Custom frontend is disabled by managed device policy.'
      )
    case 'safe_mode_disabled':
      return t(
        'settings.appearance.customFrontend.errors.safe_mode_disabled',
        'Custom frontend is disabled in safe mode for this session.'
      )
    case 'unknown':
      return t(
        'settings.appearance.customFrontend.errors.unknown',
        'Could not complete the custom frontend action. Try again.'
      )
  }
}

export function CustomFrontendSetting({ forceVisible = false }: { forceVisible?: boolean }) {
  const t = useTranslate()
  const isWebClient = isWebClientLocation()
  const appApi = !isWebClient && typeof window !== 'undefined' ? window.api?.app : undefined
  const getState = appApi?.getCustomFrontendState
  const onStateChanged = appApi?.onCustomFrontendStateChanged

  const [state, setState] = useState<CustomFrontendPublicState | null>(null)
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null)
  const [actionErrorCode, setActionErrorCode] = useState<DisplayErrorCode | null>(null)
  const mountedRef = useRef(true)
  const actionInFlightRef = useRef(false)
  const cursorRef = useRef({ state: null as CustomFrontendPublicState | null, pushSeq: 0 })

  const commitState = (next: CustomFrontendPublicState, seq?: number): boolean => {
    const { state: prev, pushSeq: p } = cursorRef.current
    if (prev && (next.epoch < prev.epoch || (next.epoch === prev.epoch && p > (seq ?? p)))) {
      return false
    }
    cursorRef.current = { state: next, pushSeq: seq === undefined ? p + 1 : p }
    setState(next)
    recordCustomFrontendSupport(getState, next.supported === true)
    return true
  }

  useEffect(() => {
    mountedRef.current = true
    cursorRef.current = { state: null, pushSeq: 0 }
    if (!getState) {
      return
    }
    let active = true
    void getState().then(
      (next) => active && commitState(next, 0),
      () => active && !cursorRef.current.state && recordCustomFrontendSupport(getState, false)
    )
    const unsubscribe = onStateChanged?.((next) => {
      if (active && commitState(next)) {
        setActionErrorCode(null)
      }
    })
    return () => {
      active = false
      mountedRef.current = false
      unsubscribe?.()
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- commitState only uses stable refs/setters and getState.
  }, [getState, onStateChanged])

  if (isWebClient || !getState || !state || !state.supported) {
    return null
  }

  const runAction = async (
    action: PendingAction,
    invoke: (() => Promise<CustomFrontendActionResult>) | undefined
  ): Promise<void> => {
    if (!invoke || actionInFlightRef.current) {
      return
    }
    actionInFlightRef.current = true
    const seq = cursorRef.current.pushSeq
    setPendingAction(action)
    setActionErrorCode(null)
    try {
      const result = await invoke()
      if (!mountedRef.current) {
        return
      }
      const committed = result?.state
        ? commitState(result.state, seq)
        : cursorRef.current.pushSeq === seq
      if (result?.canceled || (result?.ok !== false && committed)) {
        setActionErrorCode(null)
      } else if (result?.ok === false) {
        const nextErr = committed
          ? (result.errorCode ?? result.state?.lastErrorCode ?? 'unknown')
          : result.errorCode &&
              (!result.state || result.state.epoch >= (cursorRef.current.state?.epoch ?? 0))
            ? result.errorCode
            : null
        if (nextErr) {
          setActionErrorCode(nextErr)
        }
      }
    } catch {
      const stale = cursorRef.current.pushSeq !== seq && cursorRef.current.state?.lastErrorCode
      if (mountedRef.current && !stale) {
        setActionErrorCode('unknown')
      }
    } finally {
      actionInFlightRef.current = false
      if (mountedRef.current) {
        setPendingAction(null)
      }
    }
  }

  const entry = getCustomFrontendEntries({ showCustomFrontend: true })[0]
  const title = t('settings.appearance.customFrontend.title', 'Custom frontend')
  const description = t(
    'settings.appearance.customFrontend.description',
    'Load a locally built renderer directory in the main window.'
  )
  const badge = getModeBadge(state.mode, t)
  const busy = pendingAction !== null
  const policyLocked = state.mode === 'disabled-by-policy'
  const safeModeLocked = state.mode === 'disabled-by-safe-mode'
  const canChoose =
    !policyLocked && !safeModeLocked && typeof appApi?.chooseCustomFrontendDirectory === 'function'
  const canReload = state.mode === 'custom' && typeof appApi?.reloadCustomFrontend === 'function'
  const canRestore =
    (state.mode === 'custom' ||
      state.mode === 'unavailable' ||
      (safeModeLocked && state.directory !== null)) &&
    typeof appApi?.restoreBundledFrontend === 'function'

  const rawErrorCode: DisplayErrorCode | null = actionErrorCode ?? state.lastErrorCode
  const isRedundantModeError =
    actionErrorCode === null &&
    ((policyLocked && rawErrorCode === 'managed_disabled') ||
      (safeModeLocked && rawErrorCode === 'safe_mode_disabled'))
  const visibleErrorCode = isRedundantModeError ? null : rawErrorCode

  const reloadButton = canReload ? (
    <Button
      key="reload"
      type="button"
      size="sm"
      variant={state.updateAvailable ? 'default' : 'outline'}
      className={ACTION_BTN_CLASS}
      disabled={busy}
      onClick={() => void runAction('reload', appApi?.reloadCustomFrontend)}
    >
      <ActionIcon pending={pendingAction === 'reload'} Icon={RefreshCw} />
      {pendingAction === 'reload'
        ? t('settings.appearance.customFrontend.actions.reloading', 'Reloading…')
        : t('settings.appearance.customFrontend.actions.reload', 'Safe reload now')}
    </Button>
  ) : null

  const updateText =
    state.mode === 'custom' && state.updateAvailable
      ? t(
          'settings.appearance.customFrontend.banners.updateAvailable',
          'New build detected in this folder. Reload safely to apply it without stopping local terminals.'
        )
      : null
  const missingText = state.directoryMissing
    ? t(
        'settings.appearance.customFrontend.banners.directoryMissing',
        'The approved build folder is temporarily unavailable (for example, while rebuilding). Your current window stays usable until you reload or restore.'
      )
    : null
  const liveParts = [updateText, missingText].filter(Boolean)
  const liveStatusText = liveParts.length > 0 ? `${title}: ${liveParts.join(' ')}` : ''

  return (
    <SearchableSetting
      id={CUSTOM_FRONTEND_SETTING_ID}
      title={title}
      description={entry?.description ?? description}
      keywords={entry?.keywords}
      forceVisible={forceVisible}
      className="space-y-3 py-3"
    >
      {/* ARIA22: pre-mount empty polite live region so first background update announces cleanly. */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {liveStatusText}
      </div>
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Label className="select-text">{title}</Label>
          <Badge variant={badge.variant}>{badge.label}</Badge>
        </div>
        <p className="select-text text-xs text-muted-foreground">{description}</p>
      </div>

      {state.directory ? (
        <div className="space-y-1 rounded-md border border-border bg-muted/40 px-3 py-2">
          <p className="text-2xs font-medium text-muted-foreground">
            {t('settings.appearance.customFrontend.directoryLabel', 'Approved build directory')}
          </p>
          <code className="block break-all font-mono text-xs text-foreground select-text">
            {state.directory}
          </code>
        </div>
      ) : null}

      {updateText ? <NoticeBanner tone="warning">{updateText}</NoticeBanner> : null}
      {missingText ? <NoticeBanner tone="warning">{missingText}</NoticeBanner> : null}

      {policyLocked ? (
        <NoticeBanner tone="muted">
          {t(
            'settings.appearance.customFrontend.banners.disabledByPolicy',
            'Custom frontend is disabled by managed device policy.'
          )}
        </NoticeBanner>
      ) : null}

      {safeModeLocked ? (
        <NoticeBanner tone="warning">
          {t(
            'settings.appearance.customFrontend.banners.disabledBySafeMode',
            'Custom frontend is disabled for this session because Orca launched in safe mode (--disable-custom-frontend or ORCA_DISABLE_CUSTOM_FRONTEND=1).'
          )}
        </NoticeBanner>
      ) : null}

      {state.mode === 'unavailable' && visibleErrorCode === null ? (
        <NoticeBanner tone="warning">
          {t(
            'settings.appearance.customFrontend.banners.unavailable',
            'Custom frontend could not be activated. Choose a valid local build folder or restore the built-in interface.'
          )}
        </NoticeBanner>
      ) : null}

      {visibleErrorCode ? (
        <NoticeBanner tone="error">{getErrorMessage(visibleErrorCode, t)}</NoticeBanner>
      ) : null}

      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
        <Button
          key="choose"
          type="button"
          size="sm"
          variant="outline"
          className={ACTION_BTN_CLASS}
          disabled={busy || !canChoose}
          onClick={() => void runAction('choose', appApi?.chooseCustomFrontendDirectory)}
        >
          <ActionIcon pending={pendingAction === 'choose'} Icon={FolderOpen} />
          {pendingAction === 'choose'
            ? t('settings.appearance.customFrontend.actions.choosing', 'Choosing…')
            : state.directory
              ? t('settings.appearance.customFrontend.actions.changeDirectory', 'Change folder…')
              : t(
                  'settings.appearance.customFrontend.actions.chooseDirectory',
                  'Choose local build folder…'
                )}
        </Button>
        {reloadButton}
        {canRestore ? (
          <Button
            key="restore"
            type="button"
            size="sm"
            variant="outline"
            className={ACTION_BTN_CLASS}
            disabled={busy}
            onClick={() => void runAction('restore', appApi?.restoreBundledFrontend)}
          >
            <ActionIcon pending={pendingAction === 'restore'} Icon={RotateCcw} />
            {pendingAction === 'restore'
              ? t('settings.appearance.customFrontend.actions.restoring', 'Restoring…')
              : t('settings.appearance.customFrontend.actions.restoreBundled', 'Restore built-in')}
          </Button>
        ) : null}
      </div>

      <p className="select-text text-xs text-muted-foreground">
        {t(
          'settings.appearance.customFrontend.storageNote',
          'Uses separate local browser storage from built-in Orca. Restoring built-in returns to your original data.'
        )}
      </p>
    </SearchableSetting>
  )
}
