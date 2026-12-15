// @vitest-environment happy-dom
import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UsageDashboardSeriesBucket } from './usage-dashboard-contract'
import {
  buildMonotoneCubicSpline,
  computeNiceAxisMax,
  evaluateCubicBezierY
} from './usage-spline-math'
import { UsageSplineChart } from './UsageSplineChart'

afterEach(cleanup)

describe('usage-spline-chart', () => {
  it('clamps monotone spline without negative overshoot', () => {
    const values = [0, 80_000_000, 0, 0]
    const baselineY = 170
    const padTop = 12
    const plotHeight = baselineY - padTop
    const niceMax = computeNiceAxisMax(80_000_000)
    const points = values.map((v, idx) => ({
      x: 44 + (idx / (values.length - 1)) * 426,
      y: baselineY - (v / niceMax) * plotHeight
    }))

    const geometry = buildMonotoneCubicSpline(points, baselineY)
    expect(geometry.segments).toHaveLength(3)

    // No Bezier control point or sampled point on the curve may dip below baselineY (SVG +Y is downward).
    for (const seg of geometry.segments) {
      expect(seg.cp1.y).toBeLessThanOrEqual(baselineY)
      expect(seg.cp2.y).toBeLessThanOrEqual(baselineY)
      expect(seg.cp1.y).toBeGreaterThanOrEqual(padTop)
      expect(seg.cp2.y).toBeGreaterThanOrEqual(padTop)
      for (let step = 0; step <= 20; step += 1) {
        const y = evaluateCubicBezierY(seg, step / 20)
        expect(y).toBeLessThanOrEqual(baselineY + 1e-9)
        expect(y).toBeGreaterThanOrEqual(padTop - 1e-9)
      }
    }

    // Hovering over the spike bucket displays its timestamp and per-provider breakdowns.
    const series: UsageDashboardSeriesBucket[] = values.map((val, idx) => {
      const hour = String(15 + idx).padStart(2, '0')
      return {
        bucketKey: `2026-12-15T${hour}`,
        bucketStartMs: new Date(2026, 11, 15, 15 + idx, 0, 0, 0).getTime(),
        byProvider: {
          codex: { tokens: val, costUsd: val > 0 ? 25 : 0, cacheSavingsUsd: 0 },
          antigravity: {
            tokens: idx === 1 ? 6_660_000 : 0,
            costUsd: idx === 1 ? 2.46 : 0,
            cacheSavingsUsd: 0
          }
        },
        totalTokens: val + (idx === 1 ? 6_660_000 : 0),
        totalCostUsd: val > 0 ? 27.46 : 0
      }
    })

    render(
      React.createElement(UsageSplineChart, {
        series,
        providerIds: ['codex', 'antigravity'],
        range: '24h',
        granularity: 'hour',
        mode: 'tokens'
      })
    )

    const svg = screen.getByRole('img', { name: /Tokens processed per hour/i })
    Object.defineProperty(svg, 'getBoundingClientRect', {
      value: () => ({
        left: 0,
        top: 0,
        width: 480,
        height: 196,
        right: 480,
        bottom: 196,
        x: 0,
        y: 0,
        toJSON: () => ({})
      })
    })

    const hitArea = screen.getByTestId('usage-spline-hit-area')
    // Bucket 1 sits at x = 46 + (1/3)*424 ≈ 187 in the 480px viewBox.
    fireEvent.mouseMove(hitArea, { clientX: 187 })

    const tooltip = screen.getByTestId('usage-spline-tooltip')
    expect(tooltip.textContent).toContain('16:00')
    expect(tooltip.textContent).toContain('Codex')
    expect(tooltip.textContent).toContain('80.0M')
    expect(tooltip.textContent).toContain('Antigravity')
    expect(tooltip.textContent).toContain('6.66M')

    // Moving pointer onto the non-overlapping readout strip keeps it open (WCAG 1.4.13 hoverable).
    fireEvent.mouseLeave(hitArea, { relatedTarget: tooltip })
    expect(screen.getByTestId('usage-spline-tooltip')).toBeTruthy()

    // Pressing Escape while hovered (even with SVG unfocused) dismisses readout without bubbling to dialog.
    const parentEscape = vi.fn()
    document.addEventListener('keydown', parentEscape)
    try {
      const escEvent = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true
      })
      act(() => {
        document.body.dispatchEvent(escEvent)
      })
      expect(screen.queryByTestId('usage-spline-tooltip')).toBeNull()
      expect(parentEscape).not.toHaveBeenCalled()
    } finally {
      document.removeEventListener('keydown', parentEscape)
    }

    // Re-hover then leave to outside clears readout.
    fireEvent.mouseMove(hitArea, { clientX: 187 })
    expect(screen.getByTestId('usage-spline-tooltip')).toBeTruthy()
    fireEvent.mouseLeave(hitArea)
    expect(screen.queryByTestId('usage-spline-tooltip')).toBeNull()
  })
})
