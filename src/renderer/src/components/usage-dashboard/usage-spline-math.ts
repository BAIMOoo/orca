import type {
  UsageDashboardProviderId,
  UsageDashboardSeriesBucket
} from './usage-dashboard-contract'

export type SplinePoint = {
  readonly x: number
  readonly y: number
}

/** Excludes legacy-only providers with missing daily cost when rendering mixed-host cost curves. */
export function resolveChartProviderIds(input: {
  readonly providerIds: readonly UsageDashboardProviderId[]
  readonly series: readonly UsageDashboardSeriesBucket[]
  readonly dailyCostPartial: boolean
  readonly excludedDailyCostProviders?: readonly UsageDashboardProviderId[]
}): readonly UsageDashboardProviderId[] {
  if (!input.dailyCostPartial) {
    return input.providerIds
  }
  if (input.excludedDailyCostProviders !== undefined) {
    const excluded = new Set(input.excludedDailyCostProviders)
    return input.providerIds.filter((pid) => !excluded.has(pid))
  }
  return input.providerIds.filter((pid) => {
    let hasTokens = false
    let hasCost = false
    for (const bucket of input.series) {
      const entry = bucket.byProvider[pid]
      if (!entry) {
        continue
      }
      if (entry.tokens > 0) {
        hasTokens = true
      }
      if (entry.costUsd > 0) {
        hasCost = true
      }
    }
    return hasCost || !hasTokens
  })
}

export type CubicBezierSegment = {
  readonly p0: SplinePoint
  readonly cp1: SplinePoint
  readonly cp2: SplinePoint
  readonly p3: SplinePoint
}

export type MonotoneSplineGeometry = {
  readonly linePath: string
  readonly areaPath: string
  readonly segments: readonly CubicBezierSegment[]
}

/** Picks a clean Y-axis ceiling divisible into 4 round tick steps (e.g. 20M/40M/60M/80M). */
export function computeNiceAxisMax(maxVal: number): number {
  if (!Number.isFinite(maxVal) || maxVal <= 0) {
    return 1
  }
  const magnitude = 10 ** Math.floor(Math.log10(maxVal))
  const normalized = maxVal / magnitude
  const niceNorm =
    normalized <= 1
      ? 1
      : normalized <= 1.2
        ? 1.2
        : normalized <= 1.6
          ? 1.6
          : normalized <= 2
            ? 2
            : normalized <= 4
              ? 4
              : normalized <= 6
                ? 6
                : normalized <= 8
                  ? 8
                  : 10
  return niceNorm * magnitude
}

/**
 * Fritsch-Carlson monotone cubic Hermite spline converted to cubic Bezier segments.
 * SVG Y increases downward, so `baselineY` is the bottom zero-line; every control point
 * is strictly clamped to `[min(y_i, y_{i+1}), max(y_i, y_{i+1})]` and `<= baselineY` so
 * steep spikes next to zero buckets can never overshoot below zero.
 */
export function buildMonotoneCubicSpline(
  points: readonly SplinePoint[],
  baselineY: number
): MonotoneSplineGeometry {
  if (points.length === 0) {
    return { linePath: '', areaPath: '', segments: [] }
  }
  if (points.length === 1) {
    const p = points[0]
    const clampedY = Math.min(baselineY, p.y)
    const linePath = `M ${p.x.toFixed(2)} ${clampedY.toFixed(2)}`
    return { linePath, areaPath: '', segments: [] }
  }

  const clampedPts = points.map((p) => ({ x: p.x, y: Math.min(baselineY, p.y) }))
  const n = clampedPts.length
  const dx: number[] = []
  const dy: number[] = []
  const slopes: number[] = []

  for (let i = 0; i < n - 1; i += 1) {
    const spanX = clampedPts[i + 1].x - clampedPts[i].x
    const spanY = clampedPts[i + 1].y - clampedPts[i].y
    dx.push(spanX)
    dy.push(spanY)
    slopes.push(Math.abs(spanX) < 1e-9 ? 0 : spanY / spanX)
  }

  const tangents = Array.from({ length: n }, () => 0)
  tangents[0] = slopes[0]
  tangents[n - 1] = slopes[n - 2]

  for (let i = 1; i < n - 1; i += 1) {
    tangents[i] = slopes[i - 1] * slopes[i] <= 0 ? 0 : (slopes[i - 1] + slopes[i]) / 2
  }

  for (let i = 0; i < n - 1; i += 1) {
    const slope = slopes[i]
    if (Math.abs(slope) < 1e-9) {
      tangents[i] = 0
      tangents[i + 1] = 0
      continue
    }
    const alpha = tangents[i] / slope
    const beta = tangents[i + 1] / slope
    const radiusSq = alpha * alpha + beta * beta
    if (radiusSq > 9) {
      const tau = 3 / Math.sqrt(radiusSq)
      tangents[i] = tau * alpha * slope
      tangents[i + 1] = tau * beta * slope
    }
  }

  const segments: CubicBezierSegment[] = []
  let linePath = `M ${clampedPts[0].x.toFixed(2)} ${clampedPts[0].y.toFixed(2)}`

  for (let i = 0; i < n - 1; i += 1) {
    const p0 = clampedPts[i]
    const p3 = clampedPts[i + 1]
    const h = dx[i]
    const segMinY = Math.min(p0.y, p3.y)
    const segMaxY = Math.min(baselineY, Math.max(p0.y, p3.y))
    const rawCp1Y = p0.y + (tangents[i] * h) / 3
    const rawCp2Y = p3.y - (tangents[i + 1] * h) / 3
    const cp1: SplinePoint = {
      x: p0.x + h / 3,
      y: Math.max(segMinY, Math.min(segMaxY, rawCp1Y))
    }
    const cp2: SplinePoint = {
      x: p3.x - h / 3,
      y: Math.max(segMinY, Math.min(segMaxY, rawCp2Y))
    }
    segments.push({ p0, cp1, cp2, p3 })
    linePath += ` C ${cp1.x.toFixed(2)} ${cp1.y.toFixed(2)}, ${cp2.x.toFixed(2)} ${cp2.y.toFixed(2)}, ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`
  }

  const first = clampedPts[0]
  const last = clampedPts[n - 1]
  const areaPath = `${linePath} L ${last.x.toFixed(2)} ${baselineY.toFixed(2)} L ${first.x.toFixed(2)} ${baselineY.toFixed(2)} Z`

  return { linePath, areaPath, segments }
}

export function evaluateCubicBezierY(segment: CubicBezierSegment, t: number): number {
  const mt = 1 - t
  return (
    mt * mt * mt * segment.p0.y +
    3 * mt * mt * t * segment.cp1.y +
    3 * mt * t * t * segment.cp2.y +
    t * t * t * segment.p3.y
  )
}

export function resolveHoveredBucketIndex(input: {
  readonly clientX: number
  readonly svgLeft: number
  readonly svgWidth: number
  readonly viewBoxWidth: number
  readonly padLeft: number
  readonly plotWidth: number
  readonly bucketCount: number
}): number {
  if (input.bucketCount <= 1 || input.svgWidth <= 0 || input.plotWidth <= 0) {
    return 0
  }
  const relX = ((input.clientX - input.svgLeft) / input.svgWidth) * input.viewBoxWidth
  const frac = Math.max(0, Math.min(1, (relX - input.padLeft) / input.plotWidth))
  return Math.round(frac * (input.bucketCount - 1))
}
