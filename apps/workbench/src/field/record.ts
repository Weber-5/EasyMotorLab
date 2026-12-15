import type { Run } from '../domain/types'
import type { FieldSequence } from './compute'
import { defaultPath, radialPeak, samplePath, type SamplePath } from './sampling'

export function fieldRecord(run: Run<FieldSequence> | undefined, state: Record<string, any>) {
  if (run?.status !== 'success' || !run.result?.frames.length) return
  const frames = run.result.frames
  const frameIndex = Number.isInteger(state.frame) && frames[state.frame] ? state.frame : 0
  const f = frames[frameIndex]
  const p = run.snapshot.input.params
  const path: SamplePath = state.path ?? defaultPath(f, p)
  const samples = samplePath(f, path)
  const order = Number(p.poles) / 2
  const harmonic =
    path.kind === 'circle' &&
    path.component === 'Br' &&
    path.count > 2 * order &&
    samples.every((s) => s.az !== null)
      ? {
          order,
          peakT: radialPeak(samples, path, order),
          normalization: '2p/r times modulus of mean Az·exp(−ipθ)',
        }
      : undefined
  const excitation = Object.fromEntries(
    Object.entries(p).filter(([k]) => k.startsWith('source') || k === 'cagePhaseDeg'),
  )
  return {
    runId: run.id,
    digest: run.snapshot.digest,
    machineId: run.snapshot.machineId,
    machineRevision: run.snapshot.machineRevision,
    model: run.snapshot.model,
    frameIndex,
    scan: run.result.scan,
    angleDeg: f.angleDeg,
    electricalDeg: f.electricalDeg,
    boundary: f.boundary,
    excitation,
    stackMm: p.stack,
    mesh: {
      scheme: 'TRI3',
      refinement: f.refinement,
      nodes: f.az.length,
      triangles: f.tags.length,
      angularNodes: f.polar ? f.axisX.length - 1 : undefined,
    },
    zones: f.zones.map((z, i) => ({ ...z, areaM2: f.areas[i], integralA: f.currents[i] })),
    units: {
      station: path.kind === 'circle' ? 'deg' : 'mm',
      az: 'Wb/m',
      bx: 'T',
      by: 'T',
      value: 'T',
      position: 'mm',
      source: 'A',
    },
    coordinates: 'x right, y up, +z out of plane, CCW+, Bt follows traversal',
    interpolation: 'Az nodal P1, B cellwise constant',
    residual: f.residual,
    reused: f.reused,
    durationMs: f.durationMs,
    stages: f.stages,
    path,
    harmonic,
    samples,
  }
}
type RecordData = NonNullable<ReturnType<typeof fieldRecord>>
export function sampleCSV(record: RecordData) {
  const {
    runId,
    digest,
    machineId,
    frameIndex,
    angleDeg,
    path,
    units,
    mesh,
    boundary,
    residual,
    excitation,
  } = record
  const headers = [
    'run_id',
    'digest',
    'machine',
    'machine_revision',
    'solver',
    'frame',
    'angle_deg',
    'component',
    'boundary',
    'triangles',
    'residual',
    ...Object.keys(excitation).map((k) => (k === 'cagePhaseDeg' ? 'cage_phase_deg' : k + '_A')),
    'station_' + units.station,
    'x_mm',
    'y_mm',
    'Az_Wb_per_m',
    'Bx_T',
    'By_T',
    'value_T',
    'element',
    'region',
  ]
  const fields = [
    runId,
    digest,
    machineId,
    record.machineRevision,
    record.model,
    frameIndex,
    angleDeg,
    path.component,
    boundary,
    mesh.triangles,
    residual,
    ...Object.values(excitation),
  ]
  const encode = (value: unknown) => {
    if (typeof value !== 'string') return String(value ?? '')
    return '"' + value.replace(/^[=+@\-\t\r]/, "'$&").replaceAll('"', '""') + '"'
  }
  return (
    [
      headers.join(','),
      ...record.samples.map((s) =>
        [
          ...fields,
          s.station,
          s.xMm,
          s.yMm,
          s.az,
          s.bx,
          s.by,
          s.value,
          s.cell,
          s.tag === null ? '' : record.zones[s.tag].id,
        ]
          .map(encode)
          .join(','),
      ),
    ].join('\r\n') + '\r\n'
  )
}
