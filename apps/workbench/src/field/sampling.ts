import type { Params } from '../domain/types'
import type { FieldResult } from './compute'

export type XY = [number, number]
export interface Circle {
  kind: 'circle'
  radiusMm: number
  startDeg: number
  clockwise: boolean
  count: number
  closed: boolean
  component: 'Br' | 'Bt'
}
export interface Line {
  kind: 'line'
  points: XY[]
  count: number
  component: 'Bx' | 'By' | 'Bt'
}
export type SamplePath = Line | Circle
export interface Sample {
  station: number
  xMm: number
  yMm: number
  az: number | null
  bx: number | null
  by: number | null
  value: number | null
  cell: number | null
  tag: number | null
}
const deg = Math.PI / 180

function interval(axis: number[], x: number) {
  let lo = 0,
    hi = axis.length - 1
  if (x < axis[0] - 1e-8 || x > axis[hi] + 1e-8) return -1
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1
    if (x < axis[mid] - 1e-10) hi = mid
    else lo = mid
  }
  return lo
}

/** Locate a point in the actual polygonal mesh, including polar chords.
 * A tie goes to the next interval, then the first containing triangle. */
export function locate(f: FieldResult, xMm: number, yMm: number) {
  if (!Number.isFinite(xMm) || !Number.isFinite(yMm)) return
  const nx = f.axisX.length - 1
  let first: number,
    pieces = 2
  if (f.polar) {
    const angle = (Math.atan2(yMm, xMm) / deg + 360) % 360
    const x = interval(f.axisX, angle)
    if (x < 0) return
    const a = f.axisX[x],
      b = f.axisX[x + 1]
    const radius =
      (Math.hypot(xMm, yMm) * Math.cos((angle - (a + b) / 2) * deg)) / Math.cos(((b - a) * deg) / 2)
    const y = interval(f.axisY, radius)
    if (y < 0) return
    if (y === 0) {
      first = x
      pieces = 1
    } else first = nx + 2 * ((y - 1) * nx + x)
  } else {
    const x = interval(f.axisX, xMm),
      y = interval(f.axisY, yMm)
    if (x < 0 || y < 0) return
    first = 2 * (y * nx + x)
  }
  for (let e = first; e < first + pieces; e++) {
    const a = f.tri[e * 3],
      b = f.tri[e * 3 + 1],
      c = f.tri[e * 3 + 2]
    const ax = f.xy[2 * a],
      ay = f.xy[2 * a + 1]
    const dx = f.xy[2 * b] - ax,
      dy = f.xy[2 * b + 1] - ay,
      ex = f.xy[2 * c] - ax,
      ey = f.xy[2 * c + 1] - ay
    const x = xMm / 1000 - ax,
      y = yMm / 1000 - ay,
      det = dx * ey - dy * ex
    const u = (x * ey - y * ex) / det,
      v = (dx * y - dy * x) / det
    if (u < -1e-7 || v < -1e-7 || u + v > 1 + 1e-7) continue
    return {
      az: (1 - u - v) * f.az[a] + u * f.az[b] + v * f.az[c],
      bx: f.b[2 * e],
      by: f.b[2 * e + 1],
      cell: e,
      tag: f.tags[e],
    }
  }
}

export function defaultPath(f: FieldResult, p: Params): SamplePath {
  if (f.polar)
    return {
      kind: 'circle',
      radiusMm: (Number(p.boreR) + Number(p.rotorR)) / 2,
      startDeg: 0,
      clockwise: false,
      count: f.axisX.length - 1,
      closed: false,
      component: 'Br',
    }
  const end = Number(p.centerWidth) / 2 + Number(p.windowWidth) + Number(p.returnWidth) / 2
  return {
    kind: 'line',
    points: [
      [-end, 0],
      [end, 0],
    ],
    count: 201,
    component: 'By',
  }
}

export function samplePath(f: FieldResult, path: SamplePath): Sample[] {
  const result: Sample[] = []
  function sample(station: number, xMm: number, yMm: number, dx: number, dy: number) {
    const point = locate(f, xMm, yMm)
    if (!point) {
      result.push({ station, xMm, yMm, az: null, bx: null, by: null, value: null, cell: null, tag: null })
      return
    }
    const value =
      path.component === 'Bx' ? point.bx : path.component === 'By' ? point.by : dx * point.bx + dy * point.by
    result.push({ station, xMm, yMm, ...point, value })
  }
  if (!Number.isSafeInteger(path.count) || path.count < 2 || path.count > 8192)
    throw new RangeError('采样数须为 2 至 8192 之间的整数。')
  if (path.kind === 'circle') {
    if (
      !f.polar ||
      typeof path.clockwise !== 'boolean' ||
      typeof path.closed !== 'boolean' ||
      !Number.isFinite(path.startDeg) ||
      Math.abs(path.startDeg) > 360 ||
      !Number.isFinite(path.radiusMm) ||
      path.radiusMm > 1e6 ||
      path.radiusMm <= 0 ||
      !['Br', 'Bt'].includes(path.component)
    )
      throw new RangeError('圆周起角和半径须有效，且半径为正。')
    const sign = path.clockwise ? -1 : 1
    for (let i = 0; i < path.count + Number(path.closed); i++) {
      const a = path.startDeg + (sign * 360 * i) / path.count
      const c = Math.cos(a * deg),
        s = Math.sin(a * deg)
      sample(
        a,
        path.radiusMm * c,
        path.radiusMm * s,
        path.component === 'Br' ? c : -sign * s,
        path.component === 'Br' ? s : sign * c,
      )
    }
  } else {
    const pts = path.points
    if (
      path.kind !== 'line' ||
      f.polar ||
      !Array.isArray(pts) ||
      pts.length < 2 ||
      pts.length > 32 ||
      !pts.every(
        (v) => Array.isArray(v) && v.length === 2 && v.every((n) => Number.isFinite(n) && Math.abs(n) <= 1e6),
      ) ||
      !['Bx', 'By', 'Bt'].includes(path.component)
    )
      throw new RangeError('路径须有 2 至 32 个有效坐标点。')
    const cumulative = [0]
    for (let i = 1; i < pts.length; i++) {
      const length = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
      if (!length || !Number.isFinite(length)) throw new RangeError('路径不能包含零长度或无效线段。')
      cumulative.push(cumulative[i - 1] + length)
    }
    let j = 0
    for (let i = 0; i < path.count; i++) {
      const dist = (cumulative.at(-1)! * i) / (path.count - 1)
      while (j + 2 < pts.length && dist >= cumulative[j + 1]) j++
      const length = cumulative[j + 1] - cumulative[j],
        local = dist - cumulative[j]
      const dx = (pts[j + 1][0] - pts[j][0]) / length,
        dy = (pts[j + 1][1] - pts[j][1]) / length
      sample(dist, pts[j][0] + dx * local, pts[j][1] + dy * local, dx, dy)
    }
  }
  return result
}

// Br = (1/r) dAz/dθ. Differentiate the p-th Fourier mode exactly, without
// differencing noisy cell values. The ±p pair gives the one-sided peak.
function fourierPeak(values: number[], order: number, radiusMm: number) {
  if (!Number.isInteger(order) || order <= 0 || 2 * order >= values.length || !(radiusMm > 0))
    throw new RangeError('采样数须大于谐波阶数的两倍。')
  let re = 0,
    im = 0
  for (let i = 0; i < values.length; i++) {
    const angle = (2 * Math.PI * i * order) / values.length
    re += values[i] * Math.cos(angle)
    im += values[i] * Math.sin(angle)
  }
  return (2 * order * Math.hypot(re, im)) / values.length / (radiusMm / 1000)
}
export function radialPeak(samples: Sample[], path: Circle, order: number) {
  if (
    path.component !== 'Br' ||
    samples.length !== path.count + Number(path.closed) ||
    samples.some((s) => s.az === null)
  )
    throw new RangeError('径向谐波需要完整的圆周磁矢势样本。')
  return fourierPeak(
    samples.slice(0, path.count).map((s) => s.az!),
    order,
    path.radiusMm,
  )
}
export function parseCircle(csv: string, radiusMm: number, order: number) {
  const lines = csv.trim().split(/\r?\n/)
  if (lines.shift() !== 'angle_deg,az_Wb_per_m') throw new Error('参考表单位不匹配。')
  const values = lines.map((line, i) => {
    const [a, v] = line.split(',')
    if (
      !v?.trim() ||
      !a.trim() ||
      !Number.isFinite(+a) ||
      !Number.isFinite(+v) ||
      Math.abs(+a - (360 * i) / lines.length) > 1e-8
    )
      throw new Error('参考表采样定义无效。')
    return +v
  })
  return { peak: fourierPeak(values, order, radiusMm), count: values.length }
}
export function comparePeak(value: number, reference: number) {
  if (![value, reference].every(Number.isFinite)) throw new Error('比较值无效。')
  const absolute = Math.abs(value - reference)
  return { absolute, relative: Math.abs(reference) < 1e-12 ? null : absolute / Math.abs(reference) }
}
