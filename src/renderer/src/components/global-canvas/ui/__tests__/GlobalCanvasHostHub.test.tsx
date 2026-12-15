// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GlobalCanvasBoard } from '../GlobalCanvasBoard'
import { GlobalCanvasHostHub } from '../GlobalCanvasHostHub'
import { makeBoardProps, makeHostHub } from './canvas-test-data'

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
})
