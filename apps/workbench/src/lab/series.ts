import type { Observation } from './session'
import { canonicalNodes } from './wiring'

export interface PlotPoint {
  row: Observation
  x?: number
  y?: number
}

interface Trace {
  points: PlotPoint[]
  segments: PlotPoint[][]
  minCurrent?: Observation
  crossings: [number, number][]
}

export function powerFactorSense(reactive?: number) {
  if (reactive === undefined || !Number.isFinite(reactive)) return ''
  return reactive > 0 ? '滞后' : reactive < 0 ? '超前' : '单位功率因数'
}

/** A failed trial may have a commanded x position even with no readings at all. */
export function reading(row: Observation, key: string) {
  const commanded = key === 'voltage' || key === 'load' || (key === 'field' && row.experiment === 'sm.v')
  const v = row.run.result?.values[key] ?? (commanded ? row.run.snapshot.input.params[key] : undefined)
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

function conditions(row: Observation, variable: string) {
  const { machineId, machineRevision, model, input } = row.run.snapshot
  const fixed = Object.entries(input.params)
    .filter(([key]) => key !== variable)
    .sort(([a], [b]) => a.localeCompare(b))
  return JSON.stringify([
    row.experiment,
    row.courseVersion,
    machineId,
    machineRevision,
    model,
    canonicalNodes(input.wires),
    input.windings,
    fixed,
  ])
}

/** Always traverse in commanded variable order. Inverse plots can double back.
 * A failure or missing ordinate interrupts the line. Repeated trials keep IDs. */
export function series(rows: Observation[], variable: string, x: string, y: string): Trace[] {
  const traces = new Map<string, Trace>()
  for (const row of rows) {
    const key = conditions(row, variable)
    if (!traces.has(key)) traces.set(key, { points: [], segments: [], crossings: [] })
    traces.get(key)!.points.push({ row, x: reading(row, x), y: reading(row, y) })
  }
  for (const trace of traces.values()) {
    trace.points.sort(
      (a, b) =>
        Number(reading(a.row, variable)) - Number(reading(b.row, variable)) ||
        a.row.sequence - b.row.sequence,
    )
    let last: Observation | undefined
    let segment: PlotPoint[] = []
    for (const point of trace.points) {
      const { row } = point
      if (!row.valid || point.x === undefined || point.y === undefined) {
        segment = []
      } else {
        if (!segment.length) trace.segments.push(segment)
        segment.push(point)
      }
      if (!row.valid) {
        last = undefined
        continue
      }
      if (row.experiment === 'sm.v') {
        const v = row.run.result!.values
        if (
          Number.isFinite(v.lineCurrent) &&
          (!trace.minCurrent || v.lineCurrent < trace.minCurrent.run.result!.values.lineCurrent)
        )
          trace.minCurrent = row
        const a = last?.run.result?.values
        if (a && a.field < v.field && a.reactive * v.reactive < 0) trace.crossings.push([a.field, v.field])
        last = row
      }
    }
  }
  return [...traces.values()]
}
