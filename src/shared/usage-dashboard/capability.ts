// Why separate from protocol: host-runtime-capabilities sits in the pre-whenReady closure, so importing protocol there would pull packed-backend-usage into startup.
export const USAGE_DASHBOARD_RUNTIME_CAPABILITY = 'usage.dashboard.v1' as const
