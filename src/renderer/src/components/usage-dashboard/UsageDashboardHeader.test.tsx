// @vitest-environment happy-dom
import fs from 'node:fs'
import path from 'node:path'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { UsageDashboardEnvironmentDescriptor } from './usage-dashboard-environments'
import { UsageDashboardHeader, type UsageDashboardHeaderProps } from './UsageDashboardHeader'

afterEach(cleanup)

const SAMPLE_ENVIRONMENTS: readonly UsageDashboardEnvironmentDescriptor[] = [
  { id: 'local', label: 'This computer', kind: 'local', online: true },
  {
    id: 'remote-long',
    label: 'production-ml-gpu-cluster-node-us-west-2-extra-long-host',
    kind: 'remote',
    online: true,
    connectionState: 'connected'
  }
]

function renderHeader(overrides: Partial<UsageDashboardHeaderProps> = {}) {
  const props: UsageDashboardHeaderProps = {
    environments: SAMPLE_ENVIRONMENTS,
    envFilter: 'all',
    providerFilter: 'all',
    scope: 'all',
    range: '7d',
    mode: 'tokens',
    isLoading: false,
    onEnvFilterChange: vi.fn(),
    onProviderFilterChange: vi.fn(),
    onScopeChange: vi.fn(),
    onRangeChange: vi.fn(),
    onModeChange: vi.fn(),
    onRefresh: vi.fn(),
    onClose: vi.fn(),
    ...overrides
  }
  const result = render(
    <TooltipProvider>
      <UsageDashboardHeader {...props} />
    </TooltipProvider>
  )
  return { ...result, props }
}

describe('UsageDashboardHeader', () => {
  it('separates wrappable main controls from the pinned top-right utility slot and uses compact 24h copy', () => {
    renderHeader()

    const topbar = screen.getByTestId('usage-dashboard-topbar')
    const main = screen.getByTestId('usage-dashboard-topbar-main')
    const controls = screen.getByTestId('usage-dashboard-topbar-controls')
    const util = screen.getByTestId('usage-dashboard-topbar-util')

    expect(Array.from(topbar.children)).toEqual([main, util])
    expect(main.contains(controls)).toBe(true)
    expect(util.contains(controls)).toBe(false)

    const rangeGroup = within(controls).getByRole('radiogroup', { name: 'Time range' })
    const rangeLabels = within(rangeGroup)
      .getAllByRole('radio')
      .map((el) => el.textContent)
    expect(rangeLabels).toEqual(['24h', '7d', '30d', '90d'])

    const utilButtons = within(util).getAllByRole('button')
    expect(utilButtons.map((el) => el.getAttribute('aria-label'))).toEqual([
      'Refresh usage data',
      'Close usage dashboard'
    ])

    const localesDir = path.join(__dirname, '..', '..', 'i18n', 'locales')
    const readRange24h = (fileName: string): unknown => {
      const parsed: unknown = JSON.parse(fs.readFileSync(path.join(localesDir, fileName), 'utf8'))
      if (typeof parsed !== 'object' || parsed === null || !('usageDashboard' in parsed)) {
        return undefined
      }
      const section: unknown = parsed.usageDashboard
      if (typeof section !== 'object' || section === null || !('range24h' in section)) {
        return undefined
      }
      return section.range24h
    }
    expect(readRange24h('en.json')).toBe('24h')
    expect(readRange24h('zh.json')).toBe('24 小时')
  })

  it('hides session scope in limits mode while keeping controls and pinned utility actions intact', () => {
    renderHeader({ mode: 'limits' })

    expect(screen.queryByRole('radiogroup', { name: 'Session scope' })).toBeNull()
    const controls = screen.getByTestId('usage-dashboard-topbar-controls')
    expect(within(controls).getByRole('radiogroup', { name: 'Time range' })).toBeTruthy()
    expect(within(controls).getByRole('radiogroup', { name: 'Display metric' })).toBeTruthy()

    const util = screen.getByTestId('usage-dashboard-topbar-util')
    expect(within(util).getByRole('button', { name: 'Refresh usage data' })).toBeTruthy()
    expect(within(util).getByRole('button', { name: 'Close usage dashboard' })).toBeTruthy()
  })

  it('wires refresh and close callbacks and disables only refresh while loading', () => {
    const { props, rerender } = renderHeader({ isLoading: false })

    const refreshBtn = screen.getByRole('button', { name: 'Refresh usage data' })
    const closeBtn = screen.getByRole('button', { name: 'Close usage dashboard' })

    expect(refreshBtn.hasAttribute('disabled')).toBe(false)
    expect(closeBtn.hasAttribute('disabled')).toBe(false)

    fireEvent.click(refreshBtn)
    fireEvent.click(closeBtn)
    expect(props.onRefresh).toHaveBeenCalledTimes(1)
    expect(props.onClose).toHaveBeenCalledTimes(1)

    rerender(
      <TooltipProvider>
        <UsageDashboardHeader {...props} isLoading={true} />
      </TooltipProvider>
    )

    expect(
      screen.getByRole('button', { name: 'Refresh usage data' }).hasAttribute('disabled')
    ).toBe(true)
    expect(
      screen.getByRole('button', { name: 'Close usage dashboard' }).hasAttribute('disabled')
    ).toBe(false)
  })

  it('applies single-line truncation protection to long environment labels and preserves topbar CSS invariants', () => {
    renderHeader({ envFilter: 'remote-long' })

    const envTrigger = screen.getByRole('button', { name: 'Filter by environment' })
    const labelSpan = envTrigger.querySelector('.orca-ud-dd-label')
    expect(labelSpan?.textContent).toBe('production-ml-gpu-cluster-node-us-west-2-extra-long-host')
    const chevron = envTrigger.querySelector('svg')
    expect(chevron?.getAttribute('class')).toContain('shrink-0')

    const cssText = fs.readFileSync(path.join(__dirname, 'usage-dashboard.css'), 'utf8')
    expect(cssText).toMatch(/\.orca-ud-topbar\s*\{[^}]*flex-wrap:\s*nowrap;/s)
    expect(cssText).toMatch(
      /\.orca-ud-topbar-util\s*\{[^}]*flex:\s*0 0 auto;[^}]*align-self:\s*flex-start;/s
    )
    expect(cssText).toMatch(/\.orca-ud-topbar-controls\s*\{[^}]*margin-left:\s*auto;/s)
    expect(cssText).toMatch(
      /\.orca-ud-dd-label\s*\{[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;[^}]*white-space:\s*nowrap;/s
    )
    expect(cssText).toMatch(
      /\.orca-ud-topbar\s+\[role='radiogroup'\]\s+\[role='radio'\]\s*\{[^}]*white-space:\s*nowrap;/s
    )
    expect(cssText).toMatch(
      /@media\s*\(max-height:\s*440px\)\s*\{[^}]*\.orca-ud-root\s*\{[^}]*\}[^}]*\.orca-ud-topbar\s*\{[^}]*flex-shrink:\s*0;/s
    )
  })
})
