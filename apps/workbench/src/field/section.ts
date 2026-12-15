import type { Input, SectionKind } from '../domain/types'
import type { Grid } from './engine'
import type { Geometry } from './geometry'
import { validateField } from './parameters'

export type Material = 'steel' | 'shaft' | 'air' | 'gap' | 'copper' | 'insulator'
export interface Zone {
  id: string
  label: string
  material: Material
  mu: number
  amp: number
  winding?: string
  direction?: number
  slot?: number
}
export interface Patch {
  x0: number
  x1: number
  y0: number
  y1: number
  tag: number
}
export interface Section {
  polar: boolean
  zones: Zone[]
  patches: Patch[]
  rows: Map<number, number>
  width: number
  height: number
}
type Span = { lo: number; hi: number; tag: number }
const names: Record<string, string> = {
  air: '空气',
  'rotor.shaft': '转轴',
  'rotor.core': '转子铁芯',
  'stator.core': '定子铁芯',
  gap: '工作气隙',
  'core.center': '中柱',
  'core.yoke': '铁轭',
  'core.return': '回磁柱',
  'insulation.main': '主绝缘',
}
const wrap = (x: number) => ((x % 360) + 360) % 360
const exact = (n: number) => Math.round(n * 1e9) / 1e9

// Mesh density is independent of the drawing dimensions. Every actual
// material edge is inserted first, only then do we bound the interval size.
export const meshPolicy = { maxSectorDeg: 2.5, maxCartesianMm: 5, maxCells: 300000, maxAxis: 8193 }

/** Preview and mesh consume the same disjoint closed cells. Coordinates
 * are either mechanical degrees × radius in mm or Cartesian mm × mm. */
export function makeSection(kind: SectionKind, input: Input): Section {
  const issue = validateField(kind, input)[0]
  if (issue) throw issue
  const p = input.params as Geometry
  const zones: Zone[] = [],
    patches: Patch[] = [],
    rows = new Map<number, number>()
  const base = new Map<string, number>()
  function passive(id: string) {
    if (base.has(id)) return base.get(id)!
    const material =
      id === 'air'
        ? 'air'
        : id === 'gap'
          ? 'gap'
          : id === 'rotor.shaft'
            ? 'shaft'
            : id === 'insulation.main'
              ? 'insulator'
              : 'steel'
    const mu = material === 'steel' ? p.muIron : material === 'shaft' ? p.muShaft : p.muAir
    const tag = zones.push({ id, label: names[id], material, mu, amp: 0 }) - 1
    base.set(id, tag)
    return tag
  }
  function conductor(id: string, label: string, source: number, sign: number, slot?: number) {
    const w = input.windings.find((w) => w.id === id)!
    const direction = w.sign * sign
    return (
      zones.push({
        id: w.regionId,
        label,
        material: 'copper',
        mu: p.muAir,
        amp: source === 0 ? 0 : direction * w.turns * source,
        winding: id,
        direction,
        ...(slot === undefined ? {} : { slot }),
      }) - 1
    )
  }
  function patch(x0: number, x1: number, y0: number, y1: number, tag: number) {
    if (!(x1 > x0 && y1 > y0)) throw { field: zones[tag].id, message: '区域未闭合或尺寸退化。' }
    patches.push({ x0: exact(x0), x1: exact(x1), y0: exact(y0), y1: exact(y1), tag })
  }
  if (kind === 'transformer') {
    const c = p.centerWidth / 2,
      w = c + p.windowWidth,
      h = p.windowHeight / 2
    const u = w + p.returnWidth,
      v = h + p.yokeHeight,
      l = p.coilHeight / 2
    const margin = Math.min(u, v) / 4
    const a = u + margin,
      b = v + margin
    const lv = c + p.coreGap,
      ins = lv + p.lvWidth,
      hv = ins + p.insulation,
      outer = hv + p.hvWidth
    const air = passive('air')
    patch(-c, c, -h, h, passive('core.center'))
    for (const sign of [-1, 1]) {
      const left = sign < 0
      const mirrored = (lo: number, hi: number, y0: number, y1: number, tag: number) =>
        patch(left ? -hi : lo, left ? -lo : hi, y0, y1, tag)
      patch(-a, a, left ? -b : v, left ? -v : b, air)
      patch(-u, u, left ? -v : h, left ? -h : v, passive('core.yoke'))
      mirrored(u, a, -v, v, air)
      mirrored(w, u, -h, h, passive('core.return'))
      mirrored(c, w, -h, -l, air)
      mirrored(c, w, l, h, air)
      mirrored(c, lv, -l, l, air)
      const side = left ? '左侧' : '右侧'
      mirrored(lv, ins, -l, l, conductor('winding.lv', '低压 · ' + side, p.sourceLV, sign))
      mirrored(ins, hv, -l, l, passive('insulation.main'))
      mirrored(hv, outer, -l, l, conductor('winding.hv', '高压 · ' + side, p.sourceHV, sign))
      mirrored(outer, w, -l, l, air)
    }
    return { polar: false, zones, patches, rows, width: 2 * a, height: 2 * b }
  }

  let radius = 0
  function ring(end: number, steps: number, background: string, spans: Span[] = []) {
    let x = 0
    const intervals: Span[] = []
    for (const span of spans) {
      const lo = exact(wrap(span.lo)),
        hi = exact(lo + (span.hi - span.lo))
      if (lo < 360) intervals.push({ lo, hi: Math.min(hi, 360), tag: span.tag })
      if (hi > 360) intervals.push({ lo: 0, hi: exact(hi - 360), tag: span.tag })
    }
    for (const { lo, hi, tag } of intervals.sort((a, b) => a.lo - b.lo)) {
      if (lo < x) throw { field: zones[tag].id, message: '相邻磁场区域发生重叠。' }
      if (lo > x) patch(x, lo, radius, end, passive(background))
      patch(lo, hi, radius, end, tag)
      x = hi
    }
    if (x < 360) patch(x, 360, radius, end, passive(background))
    rows.set(exact(end), steps)
    radius = end
  }
  const span = (a: number, half: number, tag: number): Span => ({ lo: a - half, hi: a + half, tag })
  const dc = kind === 'dc'
  const core = dc ? 'stator.core' : 'rotor.core'
  const poles = (half: number) =>
    Array.from({ length: p.poles }, (_, i) =>
      span((i * 360) / p.poles + (dc ? 0 : p.angleDeg), half, passive(core)),
    )
  function salient() {
    const sides = poles(p.neckHalf)
    for (let i = 0; i < p.poles; i++) {
      const a = (i * 360) / p.poles + (dc ? 0 : p.angleDeg)
      for (const s of [-1, 1]) {
        const tag = conductor(
          dc ? 'stator.field' : 'rotor.field',
          `极 ${i + 1} · ${s > 0 ? '正角侧' : '负角侧'}`,
          p.sourceField,
          s * (i % 2 ? -1 : 1),
        )
        sides.push(span(a + (s * (p.neckHalf + p.coilHalf)) / 2, (p.coilHalf - p.neckHalf) / 2, tag))
      }
    }
    return sides
  }
  function armature(layer: number) {
    const spans: Span[] = []
    for (const winding of input.windings.filter((w) => w.id.includes('armature'))) {
      for (const side of winding.sides ?? []) {
        if (side.layer !== layer) continue
        const amp = dc ? p.sourceArmature : p['source' + winding.phase]
        const label = `${winding.phase ?? '电枢'} · 槽 ${side.slot} · 层 ${layer}`
        const tag = conductor(winding.id, label, amp, side.sign, side.slot)
        spans.push(span(((side.slot - 1) * 360) / p.slots + (dc ? p.angleDeg : 0), p.slotHalf, tag))
      }
    }
    return spans
  }
  ring(p.shaftR, 3, 'rotor.shaft')
  if (dc) {
    ring(p.slotEndR, 10, 'rotor.core')
    ring(Math.sqrt((p.rotorR ** 2 + p.slotEndR ** 2) / 2), 3, 'rotor.core', armature(2))
    ring(p.rotorR, 3, 'rotor.core', armature(1))
  } else if (kind === 'sm') {
    ring(p.yokeR, 5, core)
    ring(p.coilInnerR, 1, 'air', poles(p.neckHalf))
    ring(p.coilOuterR, 8, 'air', salient())
    ring(p.stemR, 1, 'air', poles(p.neckHalf))
    ring(p.rotorR, 4, 'air', poles(p.shoeHalf))
  } else {
    ring(p.rotorSlotR, 10, 'rotor.core')
    const spans: Span[] = []
    if (kind === 'im') {
      for (let i = 0; i < p.rotorSlots; i++) {
        const a = (i * 360) / p.rotorSlots
        const source = p.sourceCage * Math.sin((((p.poles * a) / 2 + p.cagePhaseDeg) * Math.PI) / 180)
        spans.push(
          span(a + p.angleDeg, p.rotorSlotHalf, conductor('rotor.cage', '导条 ' + (i + 1), source, 1, i + 1)),
        )
      }
    } else {
      const count = p.rotorSlots / (2 * p.poles),
        pitch = 360 / p.poles
      for (let pole = 0; pole < p.poles; pole++) {
        for (const sign of [-1, 1])
          for (let i = 0; i < count; i++) {
            const a = p.angleDeg + pole * pitch + ((sign * pitch) / 4) * (1 + (i + 0.5) / count)
            const label = `极 ${pole + 1} · ${sign > 0 ? '正角侧' : '负角侧'} ${i + 1}`
            spans.push(
              span(
                a,
                p.rotorSlotHalf,
                conductor('rotor.field', label, p.sourceField, (pole % 2 ? -1 : 1) * sign),
              ),
            )
          }
      }
    }
    ring(p.rotorR, 6, 'rotor.core', spans)
  }
  ring(p.boreR, 2, 'gap')
  if (dc) {
    ring(p.stemR, 3, 'air', poles(p.shoeHalf))
    ring(p.coilInnerR, 1, 'air', poles(p.neckHalf))
    ring(p.coilOuterR, 5, 'air', salient())
    ring(p.yokeR, 1, 'air', poles(p.neckHalf))
  } else ring(p.slotEndR, 6, 'stator.core', armature(1))
  ring(p.outerR, 4, 'stator.core')
  return { polar: true, zones, patches, rows, width: radius * 2, height: radius * 2 }
}

export function gridPlan(section: Section, refinement: number, angleDeg: number, stackMm: number): Grid {
  const { polar, patches, rows } = section
  function axis(edges: number[], radial: boolean) {
    const nodes: number[] = [],
      position = new Map<number, number>()
    const sorted = Array.from(new Set(edges)).sort((a, b) => a - b)
    nodes.push(sorted[0])
    position.set(sorted[0], 0)
    for (let i = 1; i < sorted.length; i++) {
      const a = sorted[i - 1],
        b = sorted[i]
      const maxStep = polar ? meshPolicy.maxSectorDeg : meshPolicy.maxCartesianMm
      const n = (radial ? rows.get(b)! : Math.ceil((b - a) / maxStep - 1e-10)) * refinement
      if (nodes.length + n > meshPolicy.maxAxis)
        throw { field: 'refinement', message: '单方向网格过密。', remedy: '检查尺寸与网格加密倍数。' }
      for (let j = 1; j < n; j++) nodes.push(a + ((b - a) * j) / n)
      nodes.push(b)
      position.set(b, nodes.length - 1)
    }
    return { nodes, position }
  }
  const { nodes: x, position: ix } = axis(
    patches.flatMap((p) => [p.x0, p.x1]),
    false,
  )
  const { nodes: y, position: iy } = axis(
    patches.flatMap((p) => [p.y0, p.y1]),
    polar,
  )
  const size = (x.length - 1) * (y.length - 1)
  if (size > meshPolicy.maxCells)
    throw { field: 'refinement', message: '当前尺寸和网格组合过大。', remedy: '降低网格加密倍数。' }
  const tags = new Array<number>(size).fill(-1)
  for (const { x0, x1, y0, y1, tag } of patches) {
    for (let j = iy.get(y0)!; j < iy.get(y1)!; j++) {
      for (let i = ix.get(x0)!; i < ix.get(x1)!; i++) {
        const k = j * (x.length - 1) + i
        if (tags[k] !== -1) throw { field: section.zones[tag].id, message: '网格被多个区域重复覆盖。' }
        tags[k] = tag
      }
    }
  }
  if (tags.includes(-1)) throw { field: 'mesh', message: '存在未指派材料的网格。' }
  return { polar, x, y, tags, mu: section.zones.map((z) => z.mu), angleDeg, stackMm, sideOnly: false }
}
