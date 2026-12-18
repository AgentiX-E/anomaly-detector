/**
 * Framework-agnostic chart data format.
 *
 * Defines ONE unified data model (series, annotations, axes, metadata) that
 * any charting library can consume without framework-specific adapters.
 *
 * @module visualize
 */

import type { AnalyzedPoint, DataPoint } from '../types.js'

/** A single data pair — the universal atom of charting libraries. */
export interface ChartPoint {
  t: number
  v: number
}

/** A named series of data points. */
export interface ChartSeries {
  id: string
  label: string
  type: 'line' | 'area' | 'band' | 'scatter'
  data: ChartPoint[]
  color?: string
  dashPattern?: number[]
  fillOpacity?: number
  companionId?: string
}

/** An annotation marker on the chart. */
export interface ChartAnnotation {
  timestamp: number
  value: number
  label: string
  description?: string
  color: string
  severity?: number
}

/** Axis configuration hints. */
export interface ChartAxes {
  x: { label?: string; type: 'time' }
  y: { label?: string; min?: number; max?: number }
}

/** Framework-agnostic chart data — the single output format. */
export interface ChartData {
  title?: string
  series: ChartSeries[]
  annotations: ChartAnnotation[]
  axes: ChartAxes
  metadata: Record<string, unknown>
}

/** Sparkline data for dashboard cards. */
export interface SparklineData {
  name: string
  currentValue: number
  status: 'normal' | 'warning' | 'critical'
  trend: 'up' | 'down' | 'flat'
  trendPercent: number
  points: ChartPoint[]
  lastUpdatedAt: number
}

function defaultAnomalyColors() {
  return { p0: '#DC2626', p1: '#F59E0B', p2: '#3B82F6' }
}

function finitePoints(points: DataPoint[]): DataPoint[] {
  return points.filter((p) => p && Number.isFinite(p.value) && Number.isFinite(p.timestamp))
}

/**
 * Build ChartData from an AnalyzedPoint and its context.
 */
export function buildChartData(
  point: AnalyzedPoint,
  context: DataPoint[],
  opts?: { metricName?: string; unit?: string }
): ChartData {
  const actualColor = '#5470C6'
  const predictedColor = '#91CC75'
  const bandColor = 'rgba(145, 204, 117, 0.15)'
  const colors = defaultAnomalyColors()
  const safeContext = finitePoints(context)

  let interval = 60_000
  if (safeContext.length > 1) {
    const delta = safeContext[safeContext.length - 1]!.timestamp - safeContext[safeContext.length - 2]!.timestamp
    if (delta > 0 && Number.isFinite(delta)) interval = delta
  }
  const lastTs = safeContext.length > 0 ? safeContext[safeContext.length - 1]!.timestamp : point.analyzedAt

  const series: ChartSeries[] = []
  if (safeContext.length > 0) {
    series.push({
      id: 'actual',
      label: 'Actual',
      type: 'line',
      data: safeContext.map((p) => ({ t: p.timestamp, v: p.value })),
      color: actualColor,
    })
  }

  const predicted = Array.isArray(point.predicted) ? point.predicted : []
  const predictedFinite = predicted
    .map((v, i) => ({ v, i }))
    .filter(({ v }) => Number.isFinite(v))
  if (predictedFinite.length > 0) {
    series.push({
      id: 'predicted',
      label: 'Predicted',
      type: 'line',
      data: predictedFinite.map(({ v, i }) => ({ t: lastTs + (i + 1) * interval, v })),
      color: predictedColor,
      dashPattern: [5, 5],
    })

    const q10 = Array.isArray(point.q10) ? point.q10 : []
    const q90 = Array.isArray(point.q90) ? point.q90 : []
    const hasBand = q10.length === predicted.length && q90.length === predicted.length &&
      predictedFinite.every(({ i }) =>
        Number.isFinite(q10[i]) && Number.isFinite(q90[i]))
    if (hasBand) {
      series.push({
        id: 'q10',
        label: 'Lower (q10)',
        type: 'band',
        data: predictedFinite.map(({ i }) => ({ t: lastTs + (i + 1) * interval, v: q10[i]! })),
        color: bandColor,
        fillOpacity: 0.15,
        companionId: 'q90',
      })
      series.push({
        id: 'q90',
        label: 'Upper (q90)',
        type: 'band',
        data: predictedFinite.map(({ i }) => ({ t: lastTs + (i + 1) * interval, v: q90[i]! })),
        color: bandColor,
        fillOpacity: 0.15,
        companionId: 'q10',
      })
    }
  }

  const annotations: ChartAnnotation[] = []
  if (point.isAnomaly) {
    const sevColor = point.jointConfidence > 0.9
      ? colors.p0
      : point.jointConfidence > 0.8
        ? colors.p1
        : colors.p2
    const lastVal = safeContext.length > 0 ? safeContext[safeContext.length - 1]!.value : 0
    annotations.push({
      timestamp: point.analyzedAt,
      value: lastVal,
      label: 'Anomaly (' + (point.jointConfidence * 100).toFixed(0) + '%)',
      description: point.attribution
        .filter((a) => Math.abs(a.contribution) > 0.1)
        .map((a) => a.dimension + ': ' + (a.contribution * 100).toFixed(0) + '%')
        .join(', '),
      color: sevColor,
      severity: point.jointConfidence,
    })
  }

  const yValues = safeContext.map((p) => p.value)
  for (const v of predictedFinite) yValues.push(v.v)
  if (yValues.length === 0) yValues.push(0)
  const yMin = Math.min(...yValues)
  const yMax = Math.max(...yValues)
  const yPad = (yMax - yMin) * 0.1 || 1

  return {
    title: opts?.metricName,
    series,
    annotations,
    axes: {
      x: { type: 'time' },
      y: {
        label: opts?.unit
          ? (opts?.metricName ?? 'Value') + ' (' + opts.unit + ')'
          : (opts?.metricName ?? 'Value'),
        min: yMin - yPad,
        max: yMax + yPad,
      },
    },
    metadata: {
      forecasterUsed: point.forecasterUsed,
      calibrationMode: point.calibrationMode,
    },
  }
}

/**
 * Build sparkline data — compact representation for dashboard cards.
 */
export function buildSparkline(
  point: AnalyzedPoint,
  context: DataPoint[],
  metricName = 'Metric'
): SparklineData {
  const safeContext = finitePoints(context)
  const recent = safeContext.slice(-Math.min(safeContext.length, 60))
  const points = recent.map((p) => ({ t: p.timestamp, v: p.value }))
  const first = recent[0]?.value ?? 0
  const last = recent[recent.length - 1]?.value ?? 0
  // Relative change; a zero baseline has no meaningful percentage change.
  const change = first !== 0 ? ((last - first) / Math.abs(first)) * 100 : 0
  const absChange = Math.abs(change)

  return {
    name: metricName,
    currentValue: last,
    status: point.jointConfidence > 0.9
      ? 'critical'
      : point.jointConfidence > 0.8
        ? 'warning'
        : 'normal',
    trend: absChange < 1 ? 'flat' : change > 0 ? 'up' : 'down',
    trendPercent: Math.round(change * 10) / 10,
    points,
    lastUpdatedAt: Number.isFinite(point.analyzedAt) ? point.analyzedAt : Date.now(),
  }
}
