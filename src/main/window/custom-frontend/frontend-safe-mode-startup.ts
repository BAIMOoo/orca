import type { App } from 'electron'
import {
  DISABLE_CUSTOM_FRONTEND_FLAG,
  isDisableCustomFrontendArgv,
  latchCustomFrontendSafeMode
} from './frontend-document-state'

export function acquireFrontendAwareInstanceLock(
  app: App,
  skip: boolean,
  options: { requestDesktopActivation: (argv: readonly string[]) => void }
): boolean {
  const disableCustomFrontend = isDisableCustomFrontendArgv(process.argv)
  if (disableCustomFrontend) {
    latchCustomFrontendSafeMode()
  }
  if (skip) {
    return true
  }
  if (!app.requestSingleInstanceLock({ disableCustomFrontend })) {
    return false
  }
  app.on('second-instance', (_event, argv, _cwd, data) => {
    if (
      (typeof data === 'object' &&
        data !== null &&
        'disableCustomFrontend' in data &&
        data.disableCustomFrontend === true) ||
      isDisableCustomFrontendArgv(argv, {})
    ) {
      latchCustomFrontendSafeMode()
      options.requestDesktopActivation([DISABLE_CUSTOM_FRONTEND_FLAG])
    } else {
      options.requestDesktopActivation(argv)
    }
  })
  return true
}
