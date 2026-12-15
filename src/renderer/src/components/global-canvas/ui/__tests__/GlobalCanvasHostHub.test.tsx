// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GlobalCanvasBoard } from '../GlobalCanvasBoard'
import { GlobalCanvasHostHub } from '../GlobalCanvasHostHub'
import { makeBoardProps, makeHostHub } from './canvas-test-data'

const THEME_CSS = readFileSync(resolve(import.meta.dirname, '../global-canvas-theme.css'), 'utf8')
const COMPONENTS_CSS = readFileSync(
  resolve(import.meta.dirname, '../global-canvas-components.css'),
  'utf8'
)

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace('#', '')
  const full = clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16)
  ]
}

function mixRgb(
  a: [number, number, number],
  pctA: number,
  b: [number, number, number]
): [number, number, number] {
  const p = pctA / 100
  return [a[0] * p + b[0] * (1 - p), a[1] * p + b[1] * (1 - p), a[2] * p + b[2] * (1 - p)]
}

function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
  const lum = (rgb: [number, number, number]): number => {
    const channel = (v: number): number => {
      const s = v / 255
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    }
    return 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2])
  }
  const l1 = lum(a)
  const l2 = lum(b)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

function cssBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css)
  return match?.[1] ?? ''
}

function extractCssVar(block: string, varName: string): string {
  const match = new RegExp(`${varName}\\s*:\\s*([^;]+);`).exec(block)
  return match?.[1]?.trim() ?? ''
}

afterEach(() => {
  cleanup()
})

describe('GlobalCanvasHostHub and HostDetailPopover', () => {
  it('shows real remote memory/cores/worktrees and honestly marks missing remote Agents as unreported (gc-1b-remote-detail-honest)', () => {
    const props = makeBoardProps()
    const { container } = render(<GlobalCanvasBoard {...props} />)

    fireEvent.click(container.querySelector('[data-host-detail-btn="runtime:mac-mini"]')!)

    const popover = container.querySelector<HTMLElement>(
      '[data-host-detail-popover="runtime:mac-mini"]'
    )!
    expect(popover).toBeTruthy()
    expect(popover.textContent).toContain('11.2 / 16 GB (70%)')
    expect(popover.textContent).toContain('10 cores')
    expect(popover.textContent).toContain('ember-proxy')

    const unreportedRow = popover.querySelector('[data-remote-agents-unreported]')!
    expect(unreportedRow).toBeTruthy()
    expect(unreportedRow.textContent).toContain('Not reported by remote')
    expect(unreportedRow.textContent).not.toMatch(/0\s*(MB|GB|%)/)
  })

  it('shows full local breakdown including Orca app, Agents, Terminals, and Worktrees', () => {
    const props = makeBoardProps()
    const { container } = render(<GlobalCanvasBoard {...props} />)

    fireEvent.click(container.querySelector('[data-host-detail-btn="local"]')!)

    const popover = container.querySelector<HTMLElement>('[data-host-detail-popover="local"]')!
    expect(popover.textContent).toContain('16.0 / 32 GB (50%)')
    expect(popover.textContent).toContain('Orca app')
    expect(popover.textContent).toContain('Agents (3)')
    expect(popover.textContent).toContain('Terminals (4)')
    expect(popover.textContent).toContain('orca / main')
    expect(popover.querySelector('[data-remote-agents-unreported]')).toBeNull()
  })

  it('renders offline, update-required, and unreachable hosts honestly without fake 0% bars', () => {
    const offlineHost = makeHostHub({
      hostId: 'runtime:offline',
      label: 'Office Box',
      isOnline: false,
      connectionState: 'disconnected',
      resources: { status: 'paused', breakdownSupported: false }
    })
    const { container, rerender } = render(
      <GlobalCanvasHostHub
        host={offlineHost}
        position={{ x: 0, y: 0 }}
        dragOffset={null}
        isDragging={false}
        onPointerDownDrag={vi.fn()}
        onOpenDetails={vi.fn()}
      />
    )

    const hub = container.querySelector('[data-host-hub="runtime:offline"]')!
    expect(hub.classList.contains('is-offline')).toBe(true)
    expect(hub.querySelector('[data-host-hub-notice]')?.textContent).toBe(
      'Offline · sampling paused'
    )
    expect(hub.textContent).not.toContain('0%')

    rerender(
      <GlobalCanvasHostHub
        host={makeHostHub({
          hostId: 'runtime:old',
          label: 'Legacy Mac',
          isOnline: true,
          resources: { status: 'update-required', breakdownSupported: false }
        })}
        position={{ x: 0, y: 0 }}
        dragOffset={null}
        isDragging={false}
        onPointerDownDrag={vi.fn()}
        onOpenDetails={vi.fn()}
      />
    )
    expect(screen.getByText('Remote update required')).toBeTruthy()

    rerender(
      <GlobalCanvasHostHub
        host={makeHostHub({
          hostId: 'runtime:lost',
          label: 'Remote Linux',
          isOnline: true,
          resources: { status: 'unreachable', breakdownSupported: false }
        })}
        position={{ x: 0, y: 0 }}
        dragOffset={null}
        isDragging={false}
        onPointerDownDrag={vi.fn()}
        onOpenDetails={vi.fn()}
      />
    )
    expect(screen.getByText('Unable to connect')).toBeTruthy()
  })

  it('marks missing remote Agents as unreported even when breakdownSupported is true (B8)', () => {
    const remotePartial = makeHostHub({
      hostId: 'runtime:partial-remote',
      label: 'Remote Linux',
      isLocal: false,
      isOnline: true,
      resources: {
        status: 'ready',
        hostMemoryUsedBytes: 16 * 1024 ** 3,
        hostMemoryTotalBytes: 32 * 1024 ** 3,
        hostMemoryPercent: 50,
        cpuCoreCount: 8,
        breakdownSupported: true,
        breakdown: {
          app: { cpu: 4, memory: 0.9 * 1024 ** 3 },
          worktrees: [
            {
              id: 'wt-remote',
              label: 'service-api',
              cpu: 9,
              memory: 1.4 * 1024 ** 3,
              sessionCount: 1
            }
          ]
        }
      }
    })
    const props = makeBoardProps({ hosts: [remotePartial] })
    const { container } = render(<GlobalCanvasBoard {...props} />)

    fireEvent.click(container.querySelector('[data-host-detail-btn="runtime:partial-remote"]')!)

    const popover = container.querySelector<HTMLElement>(
      '[data-host-detail-popover="runtime:partial-remote"]'
    )!
    expect(popover.textContent).toContain('16.0 / 32 GB (50%)')
    expect(popover.textContent).toContain('8 cores')
    expect(popover.textContent).toContain('Orca app')
    expect(popover.textContent).toContain('service-api')

    const unreportedRow = popover.querySelector('[data-remote-agents-unreported]')
    expect(unreportedRow).toBeTruthy()
    expect(unreportedRow?.textContent).toContain('Not reported by remote')
    expect(unreportedRow?.textContent).not.toMatch(/0\s*(MB|GB|%)/)
  })

  it('meets WCAG AA >= 4.5:1 contrast for dark primary Quick Peek CTA and light offline Host Hub status (B12)', () => {
    const lightRoot = cssBlock(THEME_CSS, '.orca-gc-root')
    const darkRoot = cssBlock(THEME_CSS, '.dark .orca-gc-root')

    const darkPrimaryBg = extractCssVar(darkRoot, '--gc-primary-bg')
    const darkPrimaryHover = extractCssVar(darkRoot, '--gc-primary-bg-hover')
    const darkPrimaryFg = extractCssVar(darkRoot, '--gc-primary-fg')
    expect(contrastRatio(parseHex(darkPrimaryFg), parseHex(darkPrimaryBg))).toBeGreaterThanOrEqual(
      4.5
    )
    expect(
      contrastRatio(parseHex(darkPrimaryFg), parseHex(darkPrimaryHover))
    ).toBeGreaterThanOrEqual(4.5)

    const lightPrimaryBg = extractCssVar(lightRoot, '--gc-primary-bg')
    const lightPrimaryFg = extractCssVar(lightRoot, '--gc-primary-fg')
    expect(
      contrastRatio(parseHex(lightPrimaryFg), parseHex(lightPrimaryBg))
    ).toBeGreaterThanOrEqual(4.5)

    const offlineHubBlock = cssBlock(COMPONENTS_CSS, '.orca-gc-hub.is-offline')
    expect(offlineHubBlock).not.toMatch(/opacity\s*:/)

    const offlineStatusBlock = cssBlock(COMPONENTS_CSS, '.orca-gc-hub-status.is-offline')
    const statusVarMatch = /color:\s*var\((--gc-ink-(?:muted|soft))\)/.exec(offlineStatusBlock)
    expect(statusVarMatch).toBeTruthy()
    const mixExpr = extractCssVar(lightRoot, statusVarMatch![1]!)
    const mixPct = Number.parseFloat(/(\d+(?:\.\d+)?)%/.exec(mixExpr)?.[1] ?? '0')
    expect(mixPct).toBeGreaterThan(0)

    const surface2Main = mixRgb(parseHex('#0a0a0a'), 5, parseHex('#ffffff'))
    const textMain = mixRgb(parseHex('#0a0a0a'), mixPct, parseHex('#ffffff'))
    expect(contrastRatio(textMain, surface2Main)).toBeGreaterThanOrEqual(4.5)

    const surface2Fallback = mixRgb(parseHex('#1f2329'), 5, parseHex('#f6f7f5'))
    const textFallback = mixRgb(parseHex('#1f2329'), mixPct, parseHex('#f6f7f5'))
    expect(contrastRatio(textFallback, surface2Fallback)).toBeGreaterThanOrEqual(4.5)
  })

  it('bounds Host Detail popover width inside narrow stages so the close button stays accessible (B14)', () => {
    const popoverBlock = cssBlock(COMPONENTS_CSS, '.orca-gc-popover')
    expect(popoverBlock).toContain('width: min(312px, calc(100% - 24px))')
    expect(popoverBlock).toContain('max-width: calc(100% - 24px)')
    expect(cssBlock(THEME_CSS, '.orca-gc-icon-btn')).toContain('flex-shrink: 0')

    const props = makeBoardProps()
    const { container } = render(<GlobalCanvasBoard {...props} />)
    fireEvent.click(container.querySelector('[data-host-detail-btn="local"]')!)
    const closeBtn = screen.getByRole('button', { name: 'Close details' })
    expect(closeBtn).toBeTruthy()
    fireEvent.click(closeBtn)
    expect(container.querySelector('[data-host-detail-popover="local"]')).toBeNull()
  })
})
