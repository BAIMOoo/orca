import { afterEach, expect, it, vi } from 'vitest'
import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { CrashReportStore } from '../crash-reporting/reports/crash-report-store'
import { resolveDiagnosticTokenEndpoint } from '../observability/diagnostic-upload-endpoint'
import { submitCrashReport } from './crash-reporting/crash-reporting-submission'
import { registerDiagnosticsHandlers } from './diagnostics'
import { registerFeedbackHandlers } from './feedback/feedback'

const { handlers, network } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  network: vi.fn(async () => new Response(null, { status: 200 }))
}))

vi.mock('electron', () => ({
  app: { getVersion: () => '1.4.214', getPath: () => '.' },
  dialog: {
    showMessageBox: () => {
      throw new Error('unexpected confirmation')
    }
  },
  net: { fetch: network },
  shell: {},
  ipcMain: {
    handle: (channel: string, callback: (event: unknown, ...args: unknown[]) => unknown) =>
      handlers.set(channel, callback),
    removeHandler: (channel: string) => handlers.delete(channel)
  }
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it('refuses reports before collection or transmission even with an injected diagnostics endpoint', async () => {
  vi.stubGlobal('__ORCA_FRIEND__', true)
  vi.stubGlobal('fetch', network)
  vi.stubEnv('ORCA_DIAGNOSTICS_TOKEN_URL', 'https://diagnostics.invalid/token')
  registerDiagnosticsHandlers()
  registerFeedbackHandlers()
  const message = 'Sending feedback and reports is disabled in the Friends Preview.'
  const identity = { githubLogin: null, githubEmail: null }
  const feedback = handlers.get('feedback:submit')
  expect(await feedback?.(null, { ...identity, feedback: 'Language request: Polish' })).toEqual({
    ok: false,
    status: null,
    error: message
  })

  const reports = CrashReportStore.fromUserData(getAppEnvironment().getPath('userData'))
  expect(await submitCrashReport(reports, { ...identity, includeDiagnosticLogs: true })).toEqual({
    ok: false,
    status: null,
    error: message,
    report: null
  })
  expect(resolveDiagnosticTokenEndpoint()).toBeNull()
  await expect(handlers.get('diagnostics:uploadBundle')?.(null, 'synthetic')).rejects.toThrow(
    message
  )
  await expect(handlers.get('diagnostics:deleteBundle')?.(null, 'synthetic')).rejects.toThrow(
    message
  )
  expect(handlers.get('diagnostics:getStatus')?.(null)).toMatchObject({
    traceFilePath: expect.stringMatching(/logs[/\\]main\.trace\.ndjson$/)
  })
  expect(network).not.toHaveBeenCalled()
})
