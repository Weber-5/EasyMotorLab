import type { Input, SectionKind, Params } from '../domain/types'
import type { Engine, FieldData } from './engine'
import { gridPlan, makeSection, meshPolicy, type Zone } from './section'

export interface FieldResult extends FieldData {
  units: { xy: 'm'; az: 'Wb/m'; b: 'T'; areas: 'm²'; currents: 'A'; axisX: '°' | 'mm'; axisY: 'mm' }
  locations: { az: 'node'; b: 'cell'; tags: 'cell'; currents: 'zone' }
  zones: Zone[]
  polar: boolean
  angleDeg?: number
  electricalDeg?: number
  axisX: number[]
  axisY: number[]
  refinement: number
  boundary: 'outerAz0'
  durationMs: number
  stages: Record<string, number>
}
export interface ScanSpec {
  startDeg: number
  endDeg: number
  stepDeg: number
  includeEnd: boolean
}
export interface FieldSequence {
  frames: FieldResult[]
  scan?: ScanSpec
}
export function fieldTransfers(f: FieldResult): ArrayBuffer[] {
  return [f.xy.buffer, f.tri.buffer, f.az.buffer, f.b.buffer, f.tags.buffer]
}

export function runField(
  solve: Engine,
  kind: SectionKind,
  input: Input,
  progress: (s: string) => void,
): FieldResult {
  const started = performance.now(),
    stages: Record<string, number> = {}
  let last = started,
    previous = ''
  function stage(label: string) {
    const now = performance.now()
    if (previous) stages[previous] = now - last
    previous = label
    last = now
    if (label) progress(label)
  }
  stage('校验截面和绕组')
  const section = makeSection(kind, input)
  const p = input.params as Record<string, number>
  const grid = gridPlan(section, p.refinement, section.polar ? p.angleDeg : 0, p.stack)
  const result = solve(
    grid,
    section.zones.map((z) => z.amp),
    stage,
  )
  stage('')
  return {
    ...result,
    units: {
      xy: 'm',
      az: 'Wb/m',
      b: 'T',
      areas: 'm²',
      currents: 'A',
      axisX: section.polar ? '°' : 'mm',
      axisY: 'mm',
    },
    locations: { az: 'node', b: 'cell', tags: 'cell', currents: 'zone' },
    polar: section.polar,
    zones: section.zones,
    axisX: grid.x,
    axisY: grid.y,
    refinement: p.refinement,
    boundary: 'outerAz0',
    durationMs: performance.now() - started,
    stages,
    ...(section.polar
      ? { angleDeg: p.angleDeg, electricalDeg: (p.angleDeg * p.poles) / 2 + p.electricalZeroDeg }
      : {}),
  }
}

export function withAngle(input: Input, angleDeg: number): Input {
  return { ...input, params: { ...input.params, angleDeg } }
}

export function scanAngles(kind: SectionKind, params: Params, spec: ScanSpec): number[] {
  const { startDeg: a, endDeg: b, stepDeg: step, includeEnd } = spec
  function invalid(message: string): never {
    throw { field: 'angleDeg', code: 'FIELD_SCAN', message, remedy: '调整范围和步长后重新提交。' }
  }
  if (kind === 'transformer') invalid('固定器身没有机械角。')
  if (
    ![a, b, step].every(Number.isFinite) ||
    Math.max(Math.abs(a), Math.abs(b)) > 360 ||
    typeof includeEnd !== 'boolean'
  )
    invalid('角度必须在 −360° 到 360° 之间。')
  if ((b - a) * step <= 0 || Math.abs(step) > Math.abs(b - a))
    invalid('步长不能为零，须与扫描方向和范围一致。')
  const span = (b - a) / step
  const onGrid = Math.abs(span - Math.round(span)) < 1e-9
  const count = onGrid ? Math.round(span) + Number(includeEnd) : Math.ceil(span)
  if (count < 2) invalid('扫描至少需要两个有效位置。')
  // Every feature edge can add at most one angular interval. A polar mesh
  // uses at most 34 radial rows per level across the supported topologies.
  const cuts =
    Math.ceil(360 / meshPolicy.maxSectorDeg) +
    1 +
    2 * Number(params.slots) +
    Math.max(6 * Number(params.poles), 2 * Number(params.rotorSlots ?? 0))
  const bytes = Math.min(meshPolicy.maxCells, cuts * 34 * Number(params.refinement) ** 2) * 89
  const max = Math.min(180, Math.floor((180 * 1024 ** 2) / bytes))
  if (!Number.isFinite(count) || count > max || !Number.isFinite(max))
    invalid('本级网格最多扫描 ' + max + ' 帧，请降低加密倍数或增大步长。')
  return Array.from({ length: count }, (_, i) => (onGrid && i === count - 1 && includeEnd ? b : a + i * step))
}
