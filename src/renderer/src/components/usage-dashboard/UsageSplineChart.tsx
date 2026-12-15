import React, { useMemo, useRef, useState } from 'react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type {
  UsageDashboardMode,
  UsageDashboardProviderId,
  UsageDashboardRange,
  UsageDashboardSeriesBucket
} from './usage-dashboard-contract'
import {
  formatAxisTick,
  formatCompactTokens,
  formatDashboardCurrency,
  formatSeriesBucketLabel,
  getUsageDashboardProviderMeta
} from './usage-dashboard-format'
import {
  buildMonotoneCubicSpline,
  computeNiceAxisMax,
  resolveHoveredBucketIndex
} from './usage-spline-math'

const VIEWBOX_WIDTH = 480
const VIEWBOX_HEIGHT = 196
const PAD_LEFT = 44
const PAD_RIGHT = 10
const PAD_TOP = 12
const PAD_BOTTOM = 26
const PLOT_WIDTH = VIEWBOX_WIDTH - PAD_LEFT - PAD_RIGHT
const PLOT_HEIGHT = VIEWBOX_HEIGHT - PAD_TOP - PAD_BOTTOM
const BASELINE_Y = PAD_TOP + PLOT_HEIGHT
const GRID_STEPS = [0, 1, 2, 3, 4] as const

export type UsageSplineChartProps = {
  readonly series: readonly UsageDashboardSeriesBucket[]
  readonly providerIds: readonly UsageDashboardProviderId[]
  readonly range: UsageDashboardRange
  readonly granularity: 'hour' | 'day'
  readonly mode: Exclude<UsageDashboardMode, 'limits'>
}

export const UsageSplineChart = React.memo(function UsageSplineChart({
  series,
  providerIds,
  range,
  granularity,
  mode
}: UsageSplineChartProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const svgRef = useRef<SVGSVGElement | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null)
  const [tooltipLeftPx, setTooltipLeftPx] = useState<number>(12)

  const isCost = mode === 'cost'

  const chartTitle =
    range === '24h'
      ? isCost
        ? t('usageDashboard.chartTitleHourlyCost', 'Estimated cost per hour')
        : t('usageDashboard.chartTitleHourlyTokens', 'Tokens processed per hour')
      : isCost
        ? t('usageDashboard.chartTitleDailyCost', 'Estimated cost per day')
        : t('usageDashboard.chartTitleDailyTokens', 'Tokens processed per day')

  const { niceMax, curves, xTickIndices } = useMemo(() => {
    let rawMax = 0
    for (const bucket of series) {
      for (const pid of providerIds) {
        const entry = bucket.byProvider[pid]
        const value = entry ? (isCost ? entry.costUsd : entry.tokens) : 0
        if (value > rawMax) {
          rawMax = value
        }
      }
    }
    const maxVal = computeNiceAxisMax(rawMax)
    const xAt = (index: number): number =>
      PAD_LEFT + (series.length <= 1 ? PLOT_WIDTH / 2 : (index / (series.length - 1)) * PLOT_WIDTH)
    const yAt = (value: number): number => BASELINE_Y - (Math.max(0, value) / maxVal) * PLOT_HEIGHT

    const builtCurves = providerIds.map((pid) => {
      const points = series.map((bucket, index) => {
        const entry = bucket.byProvider[pid]
        const value = entry ? (isCost ? entry.costUsd : entry.tokens) : 0
        return { x: xAt(index), y: yAt(value) }
      })
      return {
        provider: pid,
        colorVar: getUsageDashboardProviderMeta(pid).colorVar,
        points,
        geometry: buildMonotoneCubicSpline(points, BASELINE_Y)
      }
    })

    const ticks =
      series.length <= 3
        ? series.map((_, idx) => idx)
        : [0, Math.floor((series.length - 1) / 2), series.length - 1]

    return { niceMax: maxVal, curves: builtCurves, xTickIndices: ticks }
  }, [series, providerIds, isCost])

  const formatMetric = (value: number): string =>
    isCost ? formatDashboardCurrency(value, intlLocale) : formatCompactTokens(value)

  const activeBucket =
    hoveredIndex !== null && hoveredIndex >= 0 && hoveredIndex < series.length
      ? series[hoveredIndex]
      : null

  const activeBucketTotal = activeBucket
    ? providerIds.reduce((sum, pid) => {
        const entry = activeBucket.byProvider[pid]
        return sum + (entry ? (isCost ? entry.costUsd : entry.tokens) : 0)
      }, 0)
    : 0

  const activeX =
    hoveredIndex !== null && series.length > 0
      ? PAD_LEFT +
        (series.length <= 1 ? PLOT_WIDTH / 2 : (hoveredIndex / (series.length - 1)) * PLOT_WIDTH)
      : 0

  const updateTooltipPosition = (index: number): void => {
    const wrapWidth = wrapRef.current?.getBoundingClientRect().width ?? 0
    if (wrapWidth <= 0 || series.length === 0) {
      return
    }
    const svgX =
      PAD_LEFT + (series.length <= 1 ? PLOT_WIDTH / 2 : (index / (series.length - 1)) * PLOT_WIDTH)
    const px = (svgX / VIEWBOX_WIDTH) * wrapWidth
    const nextLeft =
      px > wrapWidth * 0.56 ? Math.max(8, px - 172) : Math.min(wrapWidth - 168, px + 12)
    setTooltipLeftPx(Math.max(8, nextLeft))
  }

  const handlePointerMove = (event: React.MouseEvent<SVGRectElement>): void => {
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect || series.length === 0) {
      return
    }
    const nextIdx = resolveHoveredBucketIndex({
      clientX: event.clientX,
      svgLeft: rect.left,
      svgWidth: rect.width,
      viewBoxWidth: VIEWBOX_WIDTH,
      padLeft: PAD_LEFT,
      plotWidth: PLOT_WIDTH,
      bucketCount: series.length
    })
    setHoveredIndex(nextIdx)
    updateTooltipPosition(nextIdx)
  }

  const handleKeyDown = (event: React.KeyboardEvent<SVGSVGElement>): void => {
    if (series.length === 0) {
      return
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      const next = hoveredIndex === null ? 0 : Math.min(series.length - 1, hoveredIndex + 1)
      setHoveredIndex(next)
      updateTooltipPosition(next)
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      const next = hoveredIndex === null ? series.length - 1 : Math.max(0, hoveredIndex - 1)
      setHoveredIndex(next)
      updateTooltipPosition(next)
    } else if (event.key === 'Escape' && hoveredIndex !== null) {
      setHoveredIndex(null)
    }
  }

  if (series.length === 0 || providerIds.length === 0) {
    return (
      <div className="orca-ud-chart-panel">
        <div className="orca-ud-section-title">{chartTitle}</div>
        <div className="orca-ud-chart-empty">
          {t('usageDashboard.chartEmpty', 'No activity for the current filter')}
        </div>
      </div>
    )
  }

  return (
    <div className="orca-ud-chart-panel">
      <div className="orca-ud-chart-header">
        <div className="orca-ud-section-title">{chartTitle}</div>
        <div className="orca-ud-chart-readout">
          {activeBucket
            ? `${formatSeriesBucketLabel(activeBucket, granularity, intlLocale)} · ${formatMetric(activeBucketTotal)}`
            : t('usageDashboard.chartHoverHint', 'Hover curve for details')}
        </div>
      </div>

      <div className="orca-ud-chart-wrap" ref={wrapRef}>
        <svg
          ref={svgRef}
          role="img"
          tabIndex={0}
          aria-label={chartTitle}
          className="orca-ud-chart-svg"
          viewBox={`0 0 ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}`}
          preserveAspectRatio="none"
          onKeyDown={handleKeyDown}
          onBlur={() => setHoveredIndex(null)}
        >
          {GRID_STEPS.map((step) => {
            const val = (niceMax * step) / 4
            const y = BASELINE_Y - (step / 4) * PLOT_HEIGHT
            return (
              <g key={`grid-${step}`}>
                <line
                  x1={PAD_LEFT}
                  y1={y.toFixed(1)}
                  x2={VIEWBOX_WIDTH - PAD_RIGHT}
                  y2={y.toFixed(1)}
                  stroke="var(--ud-grid-line)"
                  strokeWidth={1}
                />
                <text
                  x={PAD_LEFT - 8}
                  y={(y + 3.5).toFixed(1)}
                  textAnchor="end"
                  fill="var(--muted-foreground)"
                  fontSize={10.5}
                >
                  {formatAxisTick(val, isCost)}
                </text>
              </g>
            )
          })}

          {curves.map((curve) => (
            <g key={curve.provider} data-provider-series={curve.provider}>
              {curve.geometry.areaPath ? (
                <path d={curve.geometry.areaPath} fill={curve.colorVar} fillOpacity={0.11} />
              ) : null}
              <path
                d={curve.geometry.linePath}
                fill="none"
                stroke={curve.colorVar}
                strokeWidth={1.65}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </g>
          ))}

          {hoveredIndex !== null ? (
            <g data-testid="usage-spline-crosshair">
              <line
                x1={activeX.toFixed(1)}
                y1={PAD_TOP}
                x2={activeX.toFixed(1)}
                y2={BASELINE_Y}
                stroke="var(--muted-foreground)"
                strokeWidth={1}
                strokeDasharray="3 3"
              />
              {curves.map((curve) => {
                const pt = curve.points[hoveredIndex]
                if (!pt) {
                  return null
                }
                return (
                  <circle
                    key={`dot-${curve.provider}`}
                    cx={pt.x.toFixed(1)}
                    cy={pt.y.toFixed(1)}
                    r={3}
                    fill={curve.colorVar}
                  />
                )
              })}
            </g>
          ) : null}

          {xTickIndices.map((bucketIdx, pos) => {
            const bucket = series[bucketIdx]
            if (!bucket) {
              return null
            }
            const x =
              PAD_LEFT +
              (series.length <= 1 ? PLOT_WIDTH / 2 : (bucketIdx / (series.length - 1)) * PLOT_WIDTH)
            const anchor = pos === 0 ? 'start' : pos === xTickIndices.length - 1 ? 'end' : 'middle'
            return (
              <text
                key={`xtick-${bucket.bucketKey}`}
                x={x.toFixed(1)}
                y={VIEWBOX_HEIGHT - 6}
                textAnchor={anchor}
                fill="var(--muted-foreground)"
                fontSize={10.5}
              >
                {formatSeriesBucketLabel(bucket, granularity, intlLocale)}
              </text>
            )
          })}

          <rect
            data-testid="usage-spline-hit-area"
            x={PAD_LEFT}
            y={PAD_TOP}
            width={PLOT_WIDTH}
            height={PLOT_HEIGHT}
            fill="transparent"
            className="cursor-crosshair"
            onMouseMove={handlePointerMove}
            onMouseLeave={() => setHoveredIndex(null)}
          />
        </svg>

        {activeBucket ? (
          <div
            role="status"
            data-testid="usage-spline-tooltip"
            className="orca-ud-chart-tooltip"
            style={{ left: `${tooltipLeftPx}px` }}
          >
            <div className="orca-ud-chart-tooltip-time">
              {formatSeriesBucketLabel(activeBucket, granularity, intlLocale)} ·{' '}
              {formatMetric(activeBucketTotal)}
            </div>
            {providerIds.map((pid) => {
              const entry = activeBucket.byProvider[pid]
              const val = entry ? (isCost ? entry.costUsd : entry.tokens) : 0
              const meta = getUsageDashboardProviderMeta(pid)
              return (
                <div key={`tt-${pid}`} className="orca-ud-chart-tooltip-row">
                  <span className="orca-ud-chart-tooltip-left">
                    <span
                      className="orca-ud-provider-dot"
                      style={{ backgroundColor: meta.colorVar }}
                    />
                    {meta.displayName}
                  </span>
                  <strong>{formatMetric(val)}</strong>
                </div>
              )
            })}
          </div>
        ) : null}
      </div>
    </div>
  )
})
