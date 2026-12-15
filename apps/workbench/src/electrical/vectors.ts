import type { SectionKind, Selection } from '../domain/types'

export type Complex = [number, number]
type Unit = 'V' | 'A'
type Vector = {
  id: string
  name: string
  unit: Unit
  vector: Complex
  start?: Complex
  target?: Selection
  color?: string
  guide?: boolean
}
export type Diagram = Vector[]
type Segment = Vector & { from: Complex; to: Complex; rotated: Complex }
export type Layer = 'running' | 'sequence'
export type Series = 'phase' | 'line'
export const magnitude = (v: Complex) => Math.hypot(...v)
export const angle = (v: Complex) => (magnitude(v) > 0 ? (Math.atan2(v[1], v[0]) * 180) / Math.PI : undefined)
const sum = (a: Complex, b: Complex): Complex => [a[0] + b[0], a[1] + b[1]]
const zero: Complex = [0, 0]
const blue = '#175de2',
  teal = '#007c73',
  gold = '#ae5105',
  plum = '#7e42bd',
  rose = '#bf3059',
  gray = '#748ba3'
const element = (id: string): Selection => ({ kind: 'element', id })
const quantity = (id: string): Selection => ({ kind: 'quantity', id })

/** All endpoints remain mathematical, in the device's original RMS units. */
export function buildDiagram(
  kind: SectionKind,
  vectors: Record<string, Complex>,
  layer: Layer,
  series: Series,
  hv = true,
): Diagram {
  const d: Diagram = []
  const add = (
    id: string,
    name: string,
    unit: Unit,
    color: string,
    target: Selection,
    start: Complex = zero,
    guide = false,
  ) => {
    const vector = vectors[id]
    if (!vector) return start
    d.push({ id: guide ? 'guide-' + id : id, name, unit, vector, start, color, target, guide })
    return sum(start, vector)
  }
  if (kind === 'dc') return d
  if (layer === 'sequence') {
    if (kind === 'transformer') return d
    const line = series === 'line'
    const phases = ['A', 'B', 'C']
    const pairs = ['AB', 'BC', 'CA']
    const voltages = line || vectors.IAB ? pairs : phases
    const currents = !line && vectors.IAB ? pairs : phases
    const colors = [blue, teal, rose]
    voltages.forEach((p, i) =>
      add('U' + p, 'U' + p, 'V', colors[i], quantity(line ? 'voltage' : 'phaseVoltage')),
    )
    currents.forEach((p, i) =>
      add('I' + p, 'I' + p, 'A', colors[i], quantity(line ? 'lineCurrent' : 'current')),
    )
    return d
  }
  add('U', kind === 'transformer' || kind === 'im' ? 'U₁' : 'U', 'V', blue, quantity('phaseVoltage'))
  add('I', kind === 'transformer' || kind === 'im' ? 'I₁' : 'I', 'A', teal, quantity('current'))
  if (kind === 'sm' || kind === 'round') {
    let end = add('E', 'E₀', 'V', plum, element('emf'))
    end = add('RaI', 'RₐI', 'V', gold, element('ra'), end)
    if (kind === 'round') add('XsI', 'jXsI', 'V', rose, element('xs'), end)
    else {
      end = add('XdId', 'jXdId', 'V', rose, element('xd'), end)
      add('XqIq', 'jXqIq', 'V', teal, element('xq'), end)
      const id = add('Id', 'Id', 'A', gold, quantity('id'))
      add('Iq', 'Iq', 'A', plum, quantity('iq'))
      add('Iq', '', 'A', gray, quantity('iq'), id, true)
      add('Id', '', 'A', gray, quantity('id'), vectors.Iq, true)
    }
  } else {
    const tx = kind === 'transformer'
    const primary = tx ? (hv ? 'Hv' : 'Lv') : '1',
      secondary = tx ? (hv ? 'Lv' : 'Hv') : '2'
    if (tx) add('Vm', 'Vm', 'V', teal, element('xm'))
    else add('Vg', 'Vg', 'V', teal, element('xm'))
    let end: Complex = tx ? add('U2p', 'U₂′', 'V', plum, quantity('secondaryVoltage')) : zero
    const rotorOpen = !tx && vectors.I2 && magnitude(vectors.I2) === 0
    end = add(
      'R2I2',
      tx ? 'R₂′I₂′' : rotorOpen ? 'V开路' : 'R₂′I₂′/s',
      'V',
      gold,
      element('r' + secondary),
      end,
    )
    end = add('X2I2', 'jX₂′I₂′', 'V', rose, element('x' + secondary), end)
    end = add('R1I', 'R₁I₁', 'V', plum, element('r' + primary), end)
    add('X1I', 'jX₁I₁', 'V', rose, element('x' + primary), end)
    const i2 = add(tx ? 'I2p' : 'I2', 'I₂′', 'A', gold, tx ? quantity('secondaryCurrent') : element('r2'))
    add('I0', 'I₀', 'A', plum, element('xm'), i2)
  }
  return d
}

export function rotate(d: Diagram, reference: Complex): Segment[] {
  const r = magnitude(reference)
  if (!(r > 0)) throw new RangeError('零向量没有参考方向。')
  const c = reference[0] / r,
    s = reference[1] / r
  const turn = ([x, y]: Complex): Complex => [c * x + s * y, c * y - s * x]
  return d.map((v) => {
    const from = turn(v.start ?? zero),
      rotated = turn(v.vector)
    return { ...v, from, to: sum(from, rotated), rotated }
  })
}

/** Independent isotropic scales share one origin. Zoom follows the chosen segment
 * without mutating model points, even for a drop much smaller than the source. */
export function project(lines: Segment[], width: number, height: number, zoom: number, focus: string) {
  const radius = { V: 0, A: 0 }
  for (const s of lines) radius[s.unit] = Math.max(radius[s.unit], magnitude(s.from), magnitude(s.to))
  const scale = (unit: Unit) => (unit === 'A' && radius.V > 0 ? 0.75 : 1) / (radius[unit] || 1)
  let xMin = 0,
    xMax = 0,
    yMin = 0,
    yMax = 0
  for (const s of lines)
    for (const [x, y] of [s.from, s.to]) {
      const k = scale(s.unit)
      xMin = Math.min(xMin, x * k)
      xMax = Math.max(xMax, x * k)
      yMin = Math.min(yMin, y * k)
      yMax = Math.max(yMax, y * k)
    }
  const fit = Math.min((width - 100) / Math.max(0.1, xMax - xMin), (height - 80) / Math.max(0.1, yMax - yMin))
  const scales = { V: scale('V') * fit * zoom, A: scale('A') * fit * zoom }
  const chosen = lines.find((l) => l.id === focus)
  const center = (axis: 0 | 1) =>
    chosen ? (scale(chosen.unit) * (chosen.from[axis] + chosen.to[axis])) / 2 : 0
  const origin: Complex = [
    width / 2 - fit * ((xMax + xMin) / 2 + (zoom - 1) * center(0)),
    height / 2 + fit * ((yMax + yMin) / 2 + (zoom - 1) * center(1)),
  ]
  const screen = ([x, y]: Complex, u: Unit): Complex => [origin[0] + x * scales[u], origin[1] - y * scales[u]]
  const labels: Complex[] = []
  return {
    origin,
    scales,
    lines: lines.map((s) => {
      const from = screen(s.from, s.unit),
        to = screen(s.to, s.unit)
      const dx = to[0] - from[0],
        dy = to[1] - from[1],
        length = Math.hypot(dx, dy)
      const theta = Math.atan2(dy, dx),
        tip = Math.min(10, length * 0.4)
      const point = (a: number): Complex => [
        to[0] - tip * Math.cos(theta + a),
        to[1] - tip * Math.sin(theta + a),
      ]
      const head = [to, point(0.43), point(-0.43)].map((p) => p.join(',')).join(' ')
      const label = (): Complex | undefined => {
        if (!length || s.guide) return
        for (const r of [21, 40, 60])
          for (const offset of [0, 1.1, -1.1, 1.7, -1.7, 2.5, -2.5]) {
            const x = to[0] + r * Math.cos(theta + offset),
              y = to[1] + r * Math.sin(theta + offset)
            if (x < 30 || x > width - 30 || y < 14 || y > height - 14) continue
            if (labels.some(([u, v]) => Math.abs(x - u) < 55 && Math.abs(y - v) < 20)) continue
            labels.push([x, y])
            return [x, y]
          }
      }
      return { ...s, from, to, head, label: label(), length }
    }),
  }
}
