import machine from '../../../../assets/machines/sm4/machine.json'
import example from '../../../../cases/sm4-field.json'
import type { Input, SectionKind } from '../domain/types'
import type { SamplePath } from './sampling'

// This adapter describes only the independently prepared FEMM comparison.
// The solver, drawing and sampler receive neither machine nor reference data.
const g = machine.geometry_mm,
  w = machine.winding,
  h = machine.angles_deg,
  m = machine.material
const conditions: Record<string, number> = {
  shaftR: g.shaft_r,
  rotorR: g.pole_shoe_r,
  boreR: g.stator_bore_r,
  outerR: g.stator_outer_r,
  stack: g.stack,
  slots: w.slots,
  poles: w.poles,
  slotHalf: h.slot_half,
  slotEndR: g.slot_end_r,
  neckHalf: h.neck_half,
  shoeHalf: h.shoe_half,
  coilHalf: h.coil_outer,
  yokeR: g.rotor_yoke_r,
  stemR: g.pole_stem_r,
  coilInnerR: g.coil_inner_r,
  coilOuterR: g.coil_outer_r,
  muIron: m.steel_mu_r,
  muAir: m.nonmagnetic_mu_r,
  muShaft: m.shaft_mu_r,
  angleDeg: example.angle_deg,
  sourceField: example.field_a,
  sourceA: example.stator_current_a,
  sourceB: example.stator_current_a,
  sourceC: example.stator_current_a,
}
export function compatible(kind: SectionKind, input: Input, path: SamplePath) {
  const winding = input.windings.find((v) => v.id === 'rotor.field')
  return (
    kind === 'sm' &&
    path.kind === 'circle' &&
    path.component === 'Br' &&
    path.radiusMm === example.radius_mm &&
    path.startDeg === 0 &&
    !path.clockwise &&
    winding?.turns === w.turns_per_pole &&
    winding.sign === 1 &&
    Object.entries(conditions).every(([k, v]) => input.params[k] === v)
  )
}
