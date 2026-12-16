// @vitest-environment happy-dom
import fs from 'node:fs'
import path from 'node:path'
import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  UsageDashboardQueryResponse,
  UsageDashboardSeriesBucket
} from './usage-dashboard-contract'
import { mergeUsageDashboardResponses } from './usage-dashboard-merge'
import {
  buildMonotoneCubicSpline,
  buildSplineChartLayout,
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
    fireEvent.mouseLeave(screen.getByTestId('usage-spline-interactive'))
    expect(screen.queryByTestId('usage-spline-tooltip')).toBeNull()
  })

  it('keeps readout active across container gap without layout jump', () => {
    const series: UsageDashboardSeriesBucket[] = [
      {
        bucketKey: '2026-12-14',
        bucketStartMs: Date.UTC(2026, 11, 14, 0, 0, 0),
        byProvider: {
          antigravity: { tokens: 200_000, costUsd: 12.5, cacheSavingsUsd: 0 },
          codex: { tokens: 100_000, costUsd: 0, cacheSavingsUsd: 0 }
        },
        totalTokens: 300_000,
        totalCostUsd: 12.5
      },
      {
        bucketKey: '2026-12-15',
        bucketStartMs: Date.UTC(2026, 11, 15, 0, 0, 0),
        byProvider: {
          antigravity: { tokens: 400_000, costUsd: 25, cacheSavingsUsd: 0 },
          codex: { tokens: 50_000, costUsd: 0, cacheSavingsUsd: 0 }
        },
        totalTokens: 450_000,
        totalCostUsd: 25
      }
    ]

    render(
      React.createElement(UsageSplineChart, {
        series,
        providerIds: ['antigravity', 'codex'],
        range: '7d',
        granularity: 'day',
        mode: 'cost',
        dailyCostCoverage: 'partial'
      })
    )

    // B4: Partial daily cost mode excludes legacy-only zero-cost Codex curve and readout.
    expect(document.querySelector('[data-provider-series="antigravity"]')).not.toBeNull()
    expect(document.querySelector('[data-provider-series="codex"]')).toBeNull()

    const svg = screen.getByRole('img', { name: /Estimated cost per day/i })
    Object.defineProperty(svg, 'getBoundingClientRect', {
      value: () => ({
        left: 0,
        top: 0,
        width: 262,
        height: 196,
        right: 262,
        bottom: 196,
        x: 0,
        y: 0,
        toJSON: () => ({})
      })
    })

    const interactive = screen.getByTestId('usage-spline-interactive')
    const hitArea = screen.getByTestId('usage-spline-hit-area')
    fireEvent.mouseMove(hitArea, { clientX: 250 })

    const tooltip = screen.getByTestId('usage-spline-tooltip')
    expect(tooltip.textContent).toContain('Antigravity')
    expect(tooltip.textContent).toContain('US$25.00')
    expect(tooltip.textContent).not.toContain('Codex')

    // B14: Crossing from hit area into SVG padding/gap and into the readout strip keeps hover active continuously.
    fireEvent.mouseLeave(hitArea, { relatedTarget: svg })
    expect(screen.getByTestId('usage-spline-tooltip')).toBeTruthy()
    fireEvent.mouseLeave(svg, { relatedTarget: interactive })
    expect(screen.getByTestId('usage-spline-tooltip')).toBeTruthy()
    fireEvent.mouseLeave(interactive, { relatedTarget: tooltip })
    expect(screen.getByTestId('usage-spline-tooltip')).toBeTruthy()

    // Leaving the shared outer interactive container clears readout cleanly.
    fireEvent.mouseLeave(interactive, { relatedTarget: document.body })
    expect(screen.queryByTestId('usage-spline-tooltip')).toBeNull()

    // B14 & B15 CSS layout invariants: fixed-height single-row readout strip & short-viewport full-modal scroll.
    const cssText = fs.readFileSync(path.join(__dirname, 'usage-dashboard.css'), 'utf8')
    expect(cssText).toMatch(
      /\.orca-ud-chart-readout-strip\s*\{[^}]*flex-wrap:\s*nowrap;[^}]*height:\s*34px;[^}]*overflow-x:\s*auto;/s
    )
    expect(cssText).toMatch(
      /@media\s*\(max-height:\s*440px\)\s*\{[^}]*\.orca-ud-root\s*\{[^}]*overflow-y:\s*auto;[^}]*\}[^}]*\.orca-ud-topbar\s*\{[^}]*flex-shrink:\s*0;[^}]*\}[^}]*\.orca-ud-body\s*\{[^}]*overflow:\s*visible;/s
    )
  })

  it('omits legacy-only cost dates and avoids sawtooth zeros across mixed-phase timezones', () => {
    const HOUR_MS = 3_600_000
    const mockSvgRect = (svg: HTMLElement): void => {
      Object.defineProperty(svg, 'getBoundingClientRect', {
        configurable: true,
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
    }

    // B4: Mixed modern + legacy 7d cost view (12/13=$10, 12/14=legacy-only 600 tok, 12/15=$20).
    const dailySeries: UsageDashboardSeriesBucket[] = [
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
      '2026-12-14',
      '2026-12-15'
    ].map((day, idx) => {
      const startMs = Date.UTC(2026, 11, 9 + idx, 0, 0, 0)
      if (day === '2026-12-13') {
        return {
          bucketKey: day,
          bucketStartMs: startMs,
          byProvider: { antigravity: { tokens: 100_000, costUsd: 10, cacheSavingsUsd: 1 } },
          totalTokens: 100_000,
          totalCostUsd: 10
        }
      }
      if (day === '2026-12-14') {
        return {
          bucketKey: day,
          bucketStartMs: startMs,
          byProvider: { codex: { tokens: 600, costUsd: 0, cacheSavingsUsd: 0 } },
          totalTokens: 600,
          totalCostUsd: 0
        }
      }
      if (day === '2026-12-15') {
        return {
          bucketKey: day,
          bucketStartMs: startMs,
          byProvider: { antigravity: { tokens: 200_000, costUsd: 20, cacheSavingsUsd: 2 } },
          totalTokens: 200_000,
          totalCostUsd: 20
        }
      }
      return {
        bucketKey: day,
        bucketStartMs: startMs,
        byProvider: {},
        totalTokens: 0,
        totalCostUsd: 0
      }
    })

    const legacyGapKeys = new Set(['2026-12-14'])
    const costLayout = buildSplineChartLayout({
      series: dailySeries,
      providerIds: ['antigravity'],
      granularity: 'day',
      isCost: true,
      padLeft: 46,
      plotWidth: 424,
      plotHeight: 158,
      baselineY: 170,
      legacyOnlyCostBucketKeys: legacyGapKeys
    })
    const agCostCurve = costLayout.curves[0]
    expect(agCostCurve?.points[5]).toBeNull()
    expect(agCostCurve?.isolatedPoints).toHaveLength(1)
    expect(agCostCurve?.isolatedPoints[0]?.x).toBeCloseTo(470, 1)
    expect(agCostCurve?.isolatedPoints[0]?.y).toBeLessThan(170)
    expect(agCostCurve?.linePath).not.toContain(costLayout.bucketXs[5]!.toFixed(2))

    // Multi-point runs on both sides of a legacy gap disconnect into two subpaths without dipping to y=0.
    const splitLayout = buildSplineChartLayout({
      series: dailySeries,
      providerIds: ['antigravity'],
      granularity: 'day',
      isCost: true,
      padLeft: 46,
      plotWidth: 424,
      plotHeight: 158,
      baselineY: 170,
      legacyOnlyCostBucketKeys: new Set(['2026-12-12'])
    })
    expect(splitLayout.curves[0]?.points[3]).toBeNull()
    expect(splitLayout.curves[0]?.linePath.match(/M /g)).toHaveLength(2)

    const costView = render(
      React.createElement(UsageSplineChart, {
        series: dailySeries,
        providerIds: ['antigravity', 'codex'],
        range: '7d',
        granularity: 'day',
        mode: 'cost',
        dailyCostCoverage: 'partial',
        excludedDailyCostProviders: ['codex'],
        legacyOnlyCostBucketKeys: legacyGapKeys
      })
    )

    expect(document.querySelector('[data-provider-series="codex"]')).toBeNull()
    const agGroup = document.querySelector('[data-provider-series="antigravity"]')
    expect(agGroup?.querySelectorAll('circle')).toHaveLength(1)

    const costSvg = screen.getByRole('img', { name: /Estimated cost per day/i })
    mockSvgRect(costSvg)
    const costHit = screen.getByTestId('usage-spline-hit-area')

    // Hovering legacy-only 12/14 shows '—' + gap notice, never US$0.00 or baseline crosshair dot.
    fireEvent.mouseMove(costHit, { clientX: costLayout.bucketXs[5]! })
    const gapReadout = screen.getByTestId('usage-spline-tooltip')
    expect(gapReadout.textContent).toContain('12/14')
    expect(gapReadout.textContent).toContain('—')
    expect(gapReadout.textContent).toContain('Unavailable on legacy')
    expect(gapReadout.textContent).not.toContain('US$0.00')
    expect(gapReadout.textContent).not.toContain('Antigravity')
    expect(screen.getByTestId('usage-spline-crosshair').querySelectorAll('circle')).toHaveLength(0)

    // Hovering modern 12/15 still shows US$20.00 and crosshair dot.
    fireEvent.mouseMove(costHit, { clientX: costLayout.bucketXs[6]! })
    expect(screen.getByTestId('usage-spline-tooltip').textContent).toContain('US$20.00')
    expect(screen.getByTestId('usage-spline-crosshair').querySelectorAll('circle')).toHaveLength(1)
    costView.unmount()

    // Tokens mode must NOT treat 12/14 as a gap (legacy hosts report daily tokens).
    const tokView = render(
      React.createElement(UsageSplineChart, {
        series: dailySeries,
        providerIds: ['antigravity', 'codex'],
        range: '7d',
        granularity: 'day',
        mode: 'tokens',
        dailyCostCoverage: 'partial',
        excludedDailyCostProviders: ['codex'],
        legacyOnlyCostBucketKeys: legacyGapKeys
      })
    )
    const tokSvg = screen.getByRole('img', { name: /Tokens processed per day/i })
    mockSvgRect(tokSvg)
    fireEvent.mouseMove(screen.getByTestId('usage-spline-hit-area'), {
      clientX: costLayout.bucketXs[5]!
    })
    expect(screen.getByTestId('usage-spline-tooltip').textContent).toContain('600')
    expect(screen.getByTestId('usage-spline-tooltip').textContent).toContain('Codex')
    tokView.unmount()

    // R3-1: Mixed-phase 24h (Shanghai :00 Antigravity $1/hr + Kolkata :30 Codex $1/hr) via real merger.
    const makeHost24h = (
      endUtcMs: number,
      offsetMinutes: number,
      provider: 'antigravity' | 'codex'
    ): UsageDashboardQueryResponse => {
      const buckets: UsageDashboardSeriesBucket[] = Array.from({ length: 24 }, (_, idx) => {
        const startMs = endUtcMs - (23 - idx) * HOUR_MS
        const shifted = new Date(startMs + offsetMinutes * 60_000)
        const key = `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}T${String(shifted.getUTCHours()).padStart(2, '0')}`
        return {
          bucketKey: key,
          bucketStartMs: startMs,
          byProvider: { [provider]: { tokens: 10_000, costUsd: 1, cacheSavingsUsd: 0 } },
          totalTokens: 10_000,
          totalCostUsd: 1
        }
      })
      return {
        schemaVersion: 1,
        generatedAtMs: endUtcMs,
        range: '24h',
        scope: 'orca',
        granularity: 'hour',
        totalSessionCount: 24,
        totals: {
          uncachedInputTokens: 240_000,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          totalProcessedTokens: 240_000,
          costUsd: 24,
          cacheSavingsUsd: 0,
          hasUnpricedModels: false
        },
        providers: [
          {
            provider,
            sessionCount: 24,
            uncachedInputTokens: 240_000,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
            outputTokens: 0,
            reasoningTokens: 0,
            totalProcessedTokens: 240_000,
            costUsd: 24,
            cacheSavingsUsd: 0,
            hasUnpricedModels: false
          }
        ],
        series: buckets,
        models: [],
        diagnostics: {
          zstFilesScanned: 0,
          zstFilesSkipped: 0,
          corruptFilesSkipped: 0,
          scanDurationMs: 1
        }
      }
    }

    const endWholeHourMs = Date.UTC(2026, 11, 15, 12, 0, 0)
    const endHalfHourMs = Date.UTC(2026, 11, 15, 12, 30, 0)
    const merged = mergeUsageDashboardResponses(
      [makeHost24h(endWholeHourMs, 480, 'antigravity'), makeHost24h(endHalfHourMs, 330, 'codex')],
      { range: '24h', scope: 'orca', nowMs: endHalfHourMs }
    )
    expect(merged.series).toHaveLength(48)

    for (const isCost of [true, false]) {
      const mixedLayout = buildSplineChartLayout({
        series: merged.series,
        providerIds: ['antigravity', 'codex'],
        granularity: 'hour',
        isCost,
        padLeft: 46,
        plotWidth: 424,
        plotHeight: 158,
        baselineY: 170
      })
      expect(mixedLayout.isMixedPhaseHourly).toBe(true)
      const [agCurve, cxCurve] = mixedLayout.curves
      const agPlotted = agCurve!.points.filter((p): p is { x: number; y: number } => p !== null)
      const cxPlotted = cxCurve!.points.filter((p): p is { x: number; y: number } => p !== null)
      expect(agPlotted).toHaveLength(24)
      expect(cxPlotted).toHaveLength(24)
      // Every plotted point stays flat at $1.00 / 10k (zero sawtooth dips to baseline y=170).
      expect(agPlotted.every((p) => p.y < 170 && Math.abs(p.y - agPlotted[0]!.y) < 1e-6)).toBe(true)
      expect(cxPlotted.every((p) => p.y < 170 && Math.abs(p.y - cxPlotted[0]!.y) < 1e-6)).toBe(true)
      expect(agCurve!.linePath).not.toContain('170.00')
      expect(cxCurve!.linePath).not.toContain('170.00')
    }

    const mixedLayout = buildSplineChartLayout({
      series: merged.series,
      providerIds: ['antigravity', 'codex'],
      granularity: 'hour',
      isCost: true,
      padLeft: 46,
      plotWidth: 424,
      plotHeight: 158,
      baselineY: 170
    })

    const mixedView = render(
      React.createElement(UsageSplineChart, {
        series: merged.series,
        providerIds: ['antigravity', 'codex'],
        range: '24h',
        granularity: 'hour',
        mode: 'cost'
      })
    )
    const mixedSvg = screen.getByRole('img', { name: /Estimated cost per hour/i })
    mockSvgRect(mixedSvg)
    const mixedHit = screen.getByTestId('usage-spline-hit-area')

    const wholeIdx = merged.series.findIndex((b) => b.bucketStartMs === endWholeHourMs)
    const halfIdx = merged.series.findIndex((b) => b.bucketStartMs === endHalfHourMs)
    expect(wholeIdx).toBeGreaterThanOrEqual(0)
    expect(halfIdx).toBeGreaterThanOrEqual(0)

    // Hovering :00 reads ONLY Antigravity US$1.00, never fake Codex US$0.00.
    fireEvent.mouseMove(mixedHit, { clientX: mixedLayout.bucketXs[wholeIdx]! })
    const wholeReadout = screen.getByTestId('usage-spline-tooltip')
    expect(wholeReadout.textContent).toContain('Antigravity')
    expect(wholeReadout.textContent).toContain('US$1.00')
    expect(wholeReadout.textContent).not.toContain('Codex')
    expect(wholeReadout.textContent).not.toContain('US$0.00')
    expect(screen.getByTestId('usage-spline-crosshair').querySelectorAll('circle')).toHaveLength(1)

    // Hovering :30 reads ONLY Codex US$1.00, never fake Antigravity US$0.00.
    fireEvent.mouseMove(mixedHit, { clientX: mixedLayout.bucketXs[halfIdx]! })
    const halfReadout = screen.getByTestId('usage-spline-tooltip')
    expect(halfReadout.textContent).toContain('Codex')
    expect(halfReadout.textContent).toContain('US$1.00')
    expect(halfReadout.textContent).not.toContain('Antigravity')
    expect(halfReadout.textContent).not.toContain('US$0.00')
    expect(screen.getByTestId('usage-spline-crosshair').querySelectorAll('circle')).toHaveLength(1)
    mixedView.unmount()
  })

  it('plots genuine zero activity hours within the same timezone phase', () => {
    const HOUR_MS = 3_600_000
    const endWholeHourMs = Date.UTC(2026, 11, 15, 16, 0, 0)
    const genuineZeroWholeMs = Date.UTC(2026, 11, 15, 14, 0, 0)
    const endHalfHourMs = Date.UTC(2026, 11, 15, 16, 30, 0)

    const mixedWithZero: UsageDashboardSeriesBucket[] = []
    for (let offset = 23; offset >= 0; offset -= 1) {
      const wholeMs = endWholeHourMs - offset * HOUR_MS
      const isZeroHour = wholeMs === genuineZeroWholeMs
      mixedWithZero.push({
        bucketKey: `2026-12-15T${String(new Date(wholeMs).getUTCHours()).padStart(2, '0')}`,
        bucketStartMs: wholeMs,
        byProvider: isZeroHour
          ? {}
          : { antigravity: { tokens: 10_000, costUsd: 1, cacheSavingsUsd: 0 } },
        totalTokens: isZeroHour ? 0 : 10_000,
        totalCostUsd: isZeroHour ? 0 : 1
      })
      const halfMs = endHalfHourMs - offset * HOUR_MS
      mixedWithZero.push({
        bucketKey: `2026-12-15T${String(new Date(halfMs).getUTCHours()).padStart(2, '0')}:30`,
        bucketStartMs: halfMs,
        byProvider: { codex: { tokens: 10_000, costUsd: 1, cacheSavingsUsd: 0 } },
        totalTokens: 10_000,
        totalCostUsd: 1
      })
    }

    const layout = buildSplineChartLayout({
      series: mixedWithZero,
      providerIds: ['antigravity', 'codex'],
      granularity: 'hour',
      isCost: true,
      padLeft: 46,
      plotWidth: 424,
      plotHeight: 158,
      baselineY: 170
    })
    const zeroIdx = mixedWithZero.findIndex((b) => b.bucketStartMs === genuineZeroWholeMs)
    expect(layout.isMixedPhaseHourly).toBe(true)
    // Antigravity owns :00 phase -> genuine 14:00 zero hour IS plotted at baseline y=170.
    expect(layout.curves[0]?.points[zeroIdx]).not.toBeNull()
    expect(layout.curves[0]?.points[zeroIdx]?.y).toBeCloseTo(170, 5)
    // Codex owns :30 phase -> 14:00 is skipped (null), never creating a fake zero dip on Codex.
    expect(layout.curves[1]?.points[zeroIdx]).toBeNull()

    render(
      React.createElement(UsageSplineChart, {
        series: mixedWithZero,
        providerIds: ['antigravity', 'codex'],
        range: '24h',
        granularity: 'hour',
        mode: 'cost'
      })
    )
    const svg = screen.getByRole('img', { name: /Estimated cost per hour/i })
    Object.defineProperty(svg, 'getBoundingClientRect', {
      configurable: true,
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

    fireEvent.mouseMove(screen.getByTestId('usage-spline-hit-area'), {
      clientX: layout.bucketXs[zeroIdx]!
    })
    const readout = screen.getByTestId('usage-spline-tooltip')
    expect(readout.textContent).toContain('Antigravity')
    expect(readout.textContent).toContain('US$0.00')
    expect(readout.textContent).not.toContain('Codex')
    const dots = screen.getByTestId('usage-spline-crosshair').querySelectorAll('circle')
    expect(dots).toHaveLength(1)
    expect(dots[0]?.getAttribute('cy')).toBe('170.0')

    // Single-host single-phase 24h series preserves uniform spacing and genuine zero plotting.
    const singleHostSeries: UsageDashboardSeriesBucket[] = Array.from({ length: 4 }, (_, i) => ({
      bucketKey: `2026-12-15T${String(12 + i).padStart(2, '0')}`,
      bucketStartMs: Date.UTC(2026, 11, 15, 12 + i, 0, 0),
      byProvider: i === 2 ? {} : { antigravity: { tokens: 5_000, costUsd: 2, cacheSavingsUsd: 0 } },
      totalTokens: i === 2 ? 0 : 5_000,
      totalCostUsd: i === 2 ? 0 : 2
    }))
    const singleLayout = buildSplineChartLayout({
      series: singleHostSeries,
      providerIds: ['antigravity'],
      granularity: 'hour',
      isCost: true,
      padLeft: 46,
      plotWidth: 424,
      plotHeight: 158,
      baselineY: 170
    })
    expect(singleLayout.isMixedPhaseHourly).toBe(false)
    expect(singleLayout.curves[0]?.points[2]?.y).toBeCloseTo(170, 5)
    expect(singleLayout.bucketXs[1] - singleLayout.bucketXs[0]).toBeCloseTo(424 / 3, 5)
  })
})
