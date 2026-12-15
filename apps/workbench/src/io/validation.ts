import type { Machine, Snapshot, SteadyResult } from '../domain/types'
import { quantities } from '../electrical/quantities'
import { labTask } from '../lab/tasks'
import type { Observation } from '../lab/session'
import { validateWires } from '../lab/wiring'

const consistent = (a: number, b: number) =>
  Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 1e-8 * Math.max(1, Math.abs(a), Math.abs(b))

/** Check the saved readings against one another, without running a newer
 * solver or deriving missing measurements from a fallback operating point. */
export function validSteady(machine: Machine, s: Snapshot, result: SteadyResult) {
  const { values: v, vectors: z } = result
  const family = machine.family
  const p = s.input.params
  if (
    !labTask(machine).instruments.every((k) => Number.isFinite(v[k])) ||
    !(Math.abs(v.kvlError) < 1e-8 && Math.abs(v.kclError) < 1e-8 && Math.abs(v.balanceError) <= 1e-6) ||
    !consistent(v.voltage, Number(p.voltage))
  )
    return false
  if (family !== 'tx') {
    if (!consistent(v.shaftPower, (v.speed * v.load * Math.PI) / 30)) return false
    if ((family === 'sm' || p.given === 'load') && !consistent(v.load, Number(p.load))) return false
    if (p.given === 'speed' && !consistent(v.speed, Number(p.speed))) return false
  }
  if (family === 'dc')
    return (
      consistent(v.power, v.voltage * v.current) &&
      consistent(v.voltage, v.emf + v.resistiveDrop + v.brushDrop)
    )
  if (!z.U || !z.I || !consistent(v.frequency, Number(p.frequency)) || !(v.frequency > 0)) return false
  const phases = family === 'tx' ? 1 : 3
  const [ur, ui] = z.U,
    [ir, ii] = z.I
  if (
    !consistent(v.phaseVoltage, Math.hypot(ur, ui)) ||
    !(v.phaseVoltage > 0) ||
    !consistent(v.current, Math.hypot(ir, ii)) ||
    !consistent(v.power, phases * (ur * ir + ui * ii)) ||
    !consistent(v.reactive, phases * (ui * ir - ur * ii))
  )
    return false
  if (family === 'tx')
    return (
      !!(z.Vm && z.U2 && z.I2 && z.U2p && z.I2p) &&
      consistent(Math.hypot(...z.U2), v.secondaryVoltage) &&
      consistent(Math.hypot(...z.I2), v.secondaryCurrent)
    )
  if (
    !['IA', 'IB', 'IC', 'UA', 'UB', 'UC', 'UAB', 'UBC', 'UCA'].every((k) => z[k]) ||
    !consistent(v.lineCurrent, Math.hypot(...z.IA)) ||
    !consistent(v.voltage, Math.hypot(...z.UAB))
  )
    return false
  if (family === 'sm')
    return (
      !!(z.E && z.Id && z.Iq) &&
      consistent(v.field, Number(p.field)) &&
      consistent(z.Id[0] + z.Iq[0], ir) &&
      consistent(z.Id[1] + z.Iq[1], ii)
    )
  return !!(z.Vg && z.I2 && z.I0) && consistent(v.rotorFrequency, v.slip * v.frequency)
}

/** False is a permanent observation outcome, not a request to reassess it.
 * Check claims of success against that record's own instrument ranges. */
export function validObservation(machine: Machine, row: Observation) {
  const task = labTask(machine)
  if (row.experiment !== task.id || !row.courseVersion) return false
  if (!row.valid) return !!row.reason.trim()
  const { run } = row,
    input = run.snapshot.input
  if (
    run.status !== 'success' ||
    !run.result ||
    row.reason.trim() ||
    (task.requirement && input.params[task.requirement.key] !== task.requirement.value) ||
    validateWires(machine, input).length
  )
    return false
  const meta = quantities(machine.kind)
  return task.instruments.every((key) => {
    const meter = row.quantities[key],
      limit = row.ranges[key],
      v = run.result!.values[key]
    return (
      meter?.unit === meta[key].unit &&
      !!meter.direction &&
      Number.isFinite(limit) &&
      limit > 0 &&
      Number.isFinite(v) &&
      Math.abs(v) <= limit
    )
  })
}
