import type { Desk } from '../domain/workspace'
import type { Run } from '../domain/types'
import { canonical } from '../domain/identity'
import { fieldRecord, fieldRegions, withAngle, type FieldSequence } from '../field'
import { makeSection } from '../field/section'
import type { SamplePath } from '../field/sampling'
import { fieldSelection } from '../field/history'
import { condition, context, csv, ensure, identity, number } from './shared'

export function fieldRuns(d: Desk) {
  return d.runs.filter(
    (run): run is Run<FieldSequence> =>
      run.snapshot.analysis !== 'steady' &&
      run.status === 'success' &&
      !!run.result &&
      'frames' in run.result &&
      run.result.frames.length > 0,
  )
}

function physicalPath(path: SamplePath): SamplePath {
  const { kind, count, component } = path
  if (kind === 'circle')
    return {
      kind,
      count,
      component,
      radiusMm: path.radiusMm,
      startDeg: path.startDeg,
      clockwise: path.clockwise,
      closed: path.closed,
    }
  return { kind, count, component, points: path.points.map(([x, y]) => [x, y]) }
}

export function fieldReport(d: Desk, runId: string, frame: number, path?: SamplePath | null) {
  ensure(d.machine.dimensional, '当前设备缺少真实尺寸，不能导出定量场数据。')
  const run = fieldRuns(d).find((r) => r.id === runId)
  ensure(
    run?.result && Number.isSafeInteger(frame) && run.result.frames[frame],
    '没有对应的场解或帧，请重新选择。',
  )
  const ctx = context(d, true)
  const info = identity(d, ctx, run, true)
  const snap = run.snapshot
  const r = fieldRecord(run, {
    frame,
    path: path === undefined ? fieldSelection(d, runId).path : (path ?? undefined),
  })
  ensure(r && r.boundary === 'outerAz0' && snap.boundary === r.boundary, '场边界或采样信息不一致。')
  ensure(canonical(snap.scan) === canonical(r.scan), '扫描条件与历史运行不一致。')
  ensure((snap.analysis === 'scan') === !!r.scan)
  const scan = r.scan
    ? {
        startDeg: number(r.scan.startDeg),
        stepDeg: number(r.scan.stepDeg),
        endDeg: number(r.scan.endDeg),
        includeEnd: r.scan.includeEnd,
      }
    : undefined
  if (scan)
    ensure(
      typeof scan.includeEnd === 'boolean' &&
        Math.abs(scan.startDeg + frame * scan.stepDeg - number(r.angleDeg)) < 1e-7,
      '扫描帧位置与输入不匹配。',
    )
  const regions = fieldRegions(d.machine.kind)
  const zones = r.zones.map((z) => {
    ensure(
      regions.includes(z.id) && ['steel', 'shaft', 'air', 'gap', 'copper', 'insulator'].includes(z.material),
    )
    ensure(z.winding === undefined || ctx.windings.has(z.winding))
    return {
      id: z.id,
      material: z.material,
      mu: number(z.mu),
      amp: number(z.amp),
      winding: z.winding,
      slot: z.slot === undefined ? undefined : number(z.slot),
      direction: z.direction === undefined ? undefined : number(z.direction),
      areaM2: number(z.areaM2),
      integralA: number(z.integralA),
    }
  })
  // Confirm that the chosen frame belongs to these actual current sources.
  // Historical solvers keep their own zone layouts and are not replayed.
  if (!info.historical) {
    const actual = r.angleDeg === undefined ? snap.input : withAngle(snap.input, r.angleDeg)
    if (!scan && r.angleDeg !== undefined) ensure(r.angleDeg === snap.input.params.angleDeg)
    const expected = makeSection(d.machine.kind, actual).zones
    ensure(
      expected.length === zones.length &&
        expected.every((z, i) => {
          const b = zones[i]
          return (
            z.id === b.id &&
            z.winding === b.winding &&
            z.slot === b.slot &&
            z.direction === b.direction &&
            z.material === b.material &&
            z.mu === b.mu &&
            Math.abs(z.amp - b.amp) <= 1e-10 * Math.max(1, Math.abs(z.amp))
          )
        }),
      '该帧的物理区或源电流与冻结工况不一致。',
    )
  }
  const mesh = {
    scheme: 'TRI3',
    refinement: number(r.mesh.refinement),
    nodes: number(r.mesh.nodes),
    triangles: number(r.mesh.triangles),
    angularNodes: r.mesh.angularNodes === undefined ? undefined : number(r.mesh.angularNodes),
  }
  if (r.harmonic) number(r.harmonic.peakT)
  const input = condition(ctx, snap.input, true)
  const excitation = Object.fromEntries(
    Object.entries(input.params).filter(([k]) => k.startsWith('source') || k === 'cagePhaseDeg'),
  )
  const samples = r.samples.map((s) => {
    ensure(s.tag === null || (Number.isSafeInteger(s.tag) && zones[s.tag]))
    ensure(s.cell === null || (Number.isSafeInteger(s.cell) && s.cell >= 0 && s.cell < r.mesh.triangles))
    for (const value of [s.az, s.bx, s.by, s.value, s.cell, s.tag])
      ensure(s.value === null ? value === null : Number.isFinite(value))
    return {
      station: number(s.station),
      xMm: number(s.xMm),
      yMm: number(s.yMm),
      az: s.az,
      bx: s.bx,
      by: s.by,
      value: s.value,
      cell: s.cell,
      tag: s.tag,
    }
  })
  return {
    schema: ctx.schema,
    machine: ctx.machine,
    ...info,
    analysis: snap.analysis,
    source: 'independent static current',
    currentReference:
      'Given winding current enters the first listed terminal. Sign refers to winding orientation. Cage currents use the specified spatial distribution.',
    inputDefinitions: ctx.inputDefinitions,
    input,
    frameIndex: frame,
    frameCount: run.result.frames.length,
    scan,
    angleDeg: r.angleDeg === undefined ? undefined : number(r.angleDeg),
    electricalDeg: r.electricalDeg === undefined ? undefined : number(r.electricalDeg),
    boundary: r.boundary,
    excitation,
    mesh,
    zones,
    units: r.units,
    coordinates: r.coordinates,
    interpolation: r.interpolation,
    residual: number(r.residual),
    path: physicalPath(r.path),
    sequence: {
      order: 'path traversal',
      endpoints:
        r.path.kind === 'line' ? 'both included' : r.path.closed ? 'repeat origin' : 'exclude final repeat',
    },
    harmonic: r.harmonic,
    samples,
  }
}
export type FieldReport = ReturnType<typeof fieldReport>
export function fieldCSV(r: FieldReport) {
  const headers = [
    '运行标识',
    '输入摘要',
    '设备',
    '设备修订',
    '工况修订',
    '求解器',
    '分析类型',
    '帧索引',
    '机械角 [°]',
    '边界',
    '三角形数',
    '相对残差',
    ...Object.keys(r.excitation).map((k) => k + ' [' + r.inputDefinitions[k].unit + ']'),
    '路径定义',
    '分量',
    '测站 [' + r.units.station + ']',
    'x [mm]',
    'y [mm]',
    'Az [Wb/m]',
    'Bx [T]',
    'By [T]',
    '分量值 [T]',
    '单元',
    '物理区索引',
    '物理区',
    '质量',
  ]
  const fixed = [
    r.runId,
    r.inputDigest,
    r.machine.id,
    r.machine.revision,
    r.revision,
    r.solver,
    r.analysis,
    r.frameIndex,
    r.angleDeg,
    r.boundary,
    r.mesh.triangles,
    r.residual,
    ...Object.values(r.excitation),
    JSON.stringify(r.path),
    r.path.component,
  ]
  return csv([
    headers,
    ...r.samples.map((s) => [
      ...fixed,
      s.station,
      s.xMm,
      s.yMm,
      s.az,
      s.bx,
      s.by,
      s.value,
      s.cell,
      s.tag,
      s.tag === null ? '' : r.zones[s.tag].id,
      s.value === null ? '域外缺测' : '有效',
    ]),
  ])
}
