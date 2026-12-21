import { useId, type ReactNode } from 'react'
import { formatClock } from './lib'

export interface ChartPoint {
  t: number
  v: number
}

export function TrendChart({
  points,
  color,
  minBound = 0,
  maxBound = 100,
  minSpan = 8,
  decimals = 0,
  height = 228
}: {
  points: ChartPoint[]
  color: string
  minBound?: number
  maxBound?: number
  minSpan?: number
  decimals?: number
  height?: number
}): ReactNode {
  const gradientId = `trend-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  if (points.length === 0) return null

  const W = 860
  const H = height
  const padL = 50
  const padR = 18
  const padT = 16
  const padB = 30
  const innerW = W - padL - padR
  const innerH = H - padT - padB

  const values = points.map((point) => point.v)
  const lowValue = Math.min(...values)
  const highValue = Math.max(...values)
  const span = Math.max(highValue - lowValue, minSpan)
  let lo = lowValue - span * 0.25
  let hi = highValue + span * 0.25
  if (lo < minBound) {
    hi += minBound - lo
    lo = minBound
  }
  if (hi > maxBound) {
    lo -= hi - maxBound
    hi = maxBound
  }
  lo = Math.max(minBound, lo)
  hi = Math.min(maxBound, hi)
  if (hi <= lo) hi = Math.min(maxBound, lo + 1)

  const first = points[0].t
  const last = points[points.length - 1].t
  const timeSpan = Math.max(1, last - first)
  const xOf = (time: number): number =>
    points.length === 1 ? padL + innerW / 2 : padL + ((time - first) / timeSpan) * innerW
  const yOf = (value: number): number => {
    const ratio = (Math.max(lo, Math.min(hi, value)) - lo) / (hi - lo)
    return padT + innerH * (1 - ratio)
  }

  const linePath = points
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${xOf(point.t).toFixed(1)} ${yOf(point.v).toFixed(1)}`)
    .join(' ')
  const baseline = padT + innerH
  const areaPath =
    points.length > 1
      ? `${linePath} L ${xOf(last).toFixed(1)} ${baseline.toFixed(1)} L ${xOf(first).toFixed(1)} ${baseline.toFixed(1)} Z`
      : ''

  const ticks = [0, 1, 2, 3, 4]
  const lastPoint = points[points.length - 1]
  const labelIndexes = points.length === 1 ? [0] : [0, Math.floor((points.length - 1) / 2), points.length - 1]

  return (
    <svg className="trend-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="指标趋势图">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      {ticks.map((tick) => {
        const y = padT + innerH * (1 - tick / 4)
        const value = lo + ((hi - lo) * tick) / 4
        return (
          <g key={tick}>
            <line x1={padL} y1={y} x2={W - padR} y2={y} className="chart-grid-line" />
            <text x={padL - 8} y={y + 4} textAnchor="end" className="chart-tick-label">
              {value.toFixed(decimals)}
            </text>
          </g>
        )
      })}
      {areaPath && <path d={areaPath} fill={`url(#${gradientId})`} />}
      {points.length > 1 && (
        <path d={linePath} fill="none" stroke={color} strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
      )}
      {labelIndexes.map((index, order) => {
        const point = points[index]
        const textAnchor = labelIndexes.length === 1 ? 'middle' : order === 0 ? 'start' : order === labelIndexes.length - 1 ? 'end' : 'middle'
        return (
          <text key={`${point.t}-${order}`} x={xOf(point.t)} y={H - 8} textAnchor={textAnchor} className="chart-tick-label">
            {formatClock(point.t)}
          </text>
        )
      })}
      <circle cx={xOf(lastPoint.t)} cy={yOf(lastPoint.v)} r="4.5" fill={color} stroke="var(--surface)" strokeWidth="2" />
    </svg>
  )
}
