import { defaultWindings, lapCoil, layout, type Shop } from './index'
import { polar, type Finish, type XYZ } from './fabricator'
import type { SectionKind, Winding } from '../domain/types'
import type { Geometry } from '../field/geometry'

function poles(shop: Shop, g: Geometry, dc: boolean, connected: boolean) {
  const base = dc ? 'stator' : 'rotor'
  const L = g.stack / 2,
    radius = dc ? g.boreR : g.rotorR
  const field = base + '.field'
  const span = g.coilOuterR - g.coilInnerR
  const pairs = (r1: number, r2: number) => [Math.min(r1, r2), Math.max(r1, r2)] as const
  shop.band(base + '.core', 'iron', ...pairs(g.yokeR, dc ? g.outerR : g.shaftR), -L, L)
  for (let i = 0; i < g.poles; i++) {
    const a = (i * 360) / g.poles
    shop.band(base + '.pole', 'steel', ...pairs(g.yokeR, g.stemR), -L, L, a - g.neckHalf, a + g.neckHalf)
    const shoe = base + '.shoe'
    const depth = Math.min(0.24, Math.abs(radius - g.stemR) / 2)
    const lip = dc ? radius + depth : radius - depth
    shop.band(shoe, 'steel', ...pairs(g.stemR, lip), -L, L, a - g.shoeHalf, a + g.shoeHalf)
    // Alternating narrow surface strips make the stack legible in isolation.
    for (let k = 0; k < 24; k++) {
      const z = L * (k / 12 - 1)
      shop.band(
        shoe,
        k % 2 ? 'iron' : 'steel',
        ...pairs(lip, radius),
        z,
        z + L / 12,
        a - g.shoeHalf,
        a + g.shoeHalf,
      )
    }
    for (const side of [-1, 1]) {
      const b = a + side * g.neckHalf,
        c = a + side * g.coilHalf
      shop.band(field, 'copper', g.coilInnerR, g.coilOuterR, -L, L, Math.min(b, c), Math.max(b, c))
    }
    if (!connected) continue
    for (let k = 0; k < 10; k++) {
      const r = g.coilInnerR + (k * span) / 10,
        t = span * 0.098
      const rr = r + t / 2,
        wire = Math.min(0.91, t * 0.42)
      const h = g.coilHalf - (wire * 57.3) / rr
      // Tracer turns follow the active sides and each end of the copper envelope.
      const path: XYZ[] = []
      for (const end of [-1, 1]) {
        const z = end * (L + 2.75)
        shop.band(
          field,
          k % 2 ? 'amber' : 'copper',
          r,
          r + t,
          z - 2.75,
          z + 2.75,
          a - g.coilHalf,
          a + g.coilHalf,
        )
        path.push(
          polar(rr, a - end * (g.coilHalf + 0.05), -end * (L - 2)),
          polar(rr, a - end * (g.coilHalf + 0.05), end * (L + 2)),
        )
        for (let t = 0; t <= 8; t++) path.push(polar(rr, a + end * h * (t / 4 - 1), end * (L + 5.52)))
      }
      shop.pipe(field, k % 2 ? 'copper' : 'amber', wire, path, true)
    }
  }
}

/** A shaped bridge follows the cylinder outside the active stack, never the chord through the shaft. */
function bridge(
  shop: Shop,
  id: string,
  finish: Finish,
  L: number,
  a: number,
  b: number,
  r0: number,
  r1: number,
  height: number,
  radius: number,
  side = 1,
) {
  const path: XYZ[] = []
  const sweep = ((b - a + 540) % 360) - 180
  for (let k = 0; k <= 12; k++) {
    const t = k / 12
    path.push(polar(r0 + (r1 - r0) * t, a + sweep * t, side * (L + height * Math.sin(Math.PI * t))))
  }
  shop.pipe(id, finish, radius, path)
}

function armature(shop: Shop, g: Geometry, reference: Winding[], verified: Set<string>) {
  const L = g.stack / 2,
    pitch = 360 / g.slots,
    h = g.slotHalf
  const r0 = g.boreR,
    r1 = g.slotEndR,
    depth = r1 - r0
  shop.band('stator.core', 'iron', r1, g.outerR, -L, L)
  for (let i = 0; i < g.slots; i++) {
    const a = i * pitch
    shop.band('stator.core', 'alloy', r0, r1, -L, L, a + h, a + pitch - h)
    shop.band('stator.core', 'ivory', r0 + 0.01 * depth, r1 - 0.01 * depth, -L, L, a - h, a - h * 0.92)
    shop.band('stator.core', 'ivory', r0 + 0.01 * depth, r1 - 0.01 * depth, -L, L, a + h * 0.92, a + h)
  }
  const wire = Math.min(depth * 0.087, r0 * Math.sin((h * Math.PI) / 180) * 0.67)
  const phases = reference.filter((w) => w.phase)
  for (const [phase, w] of phases.entries()) {
    const id = w.partId
    // Show the isolated slot positions even if the connection table is
    // unavailable. Only verified, complete pairs may extend beyond the stack.
    const sides = w.sides!
    const finish = (['amber', 'copper', 'bronze'] as const)[phase]
    for (const side of sides) {
      const a = (side.slot - 1) * pitch
      shop.band(id, finish, r0 + depth * 0.035, r1 - depth * 0.035, -L, L, a - h * 0.92, a + h * 0.92)
    }
    if (!verified.has(id)) continue
    for (let j = 0; j < sides.length; j += 2) {
      const a = (sides[j].slot - 1) * pitch,
        b = (sides[j + 1].slot - 1) * pitch
      // Each sign-positive leg returns once through a negative leg of the same phase.
      // On the lead end adjacent coils join in series, leaving two free phase ends.
      for (let strand = 0; strand < 3; strand++) {
        const r = r0 + depth * (0.18 + strand * 0.28)
        const lift = 10 + phase * 3.2 + (j % 6) * 1.35
        bridge(shop, id, finish, L, a, b, r, r, lift, wire)
        if (j + 2 < sides.length)
          bridge(shop, id, finish, L, b, (sides[j + 2].slot - 1) * pitch, r, r, lift, wire, -1)
      }
    }
    // Short leads stop at the end-turn bundle. Terminal-board routing is schematic.
    for (const side of [sides[0], sides[sides.length - 1]]) {
      const a = (side.slot - 1) * pitch
      shop.pipe(id, finish, wire, [
        polar(r0 + depth / 2, a, -L),
        polar(r0 + depth / 2, a, -L - 14),
        polar(r1, a, -L - 22),
      ])
    }
  }
}

function dcArmature(shop: Shop, g: Geometry, verified: Set<string>) {
  const L = g.stack / 2,
    pitch = 360 / g.slots,
    h = g.slotHalf,
    s = g.shaftR
  const ro = g.rotorR,
    ri = g.slotEndR,
    d = (ro - ri) / 2,
    R = s + 12
  shop.band('rotor.core', 'iron', s, ri, -L, L)
  shop.band('rotor.mica', 'carbon', s, R - 3, L + 25, L + 54)
  const wire = Math.min(1.35, d * 0.27, ri * Math.sin((h * Math.PI) / 180) * 0.75)
  for (let i = 0; i < g.slots; i++) {
    const coil = lapCoil(i + 1, g.slots, g.poles),
      a = i * pitch,
      b = a + 360 / g.poles
    // Preserve one witness coil as a separate mesh under the winding identity.
    const trace = i === 0 && verified.has('rotor.armature')
    const id = trace ? 'rotor.armature/C1' : 'rotor.armature'
    const f = i === 0 ? 'amber' : 'copper'
    shop.band('rotor.core', 'steel', ri, ro, -L, L, a + h, a + pitch - h)
    const middle = Math.sqrt((ri * ri + ro * ro) / 2)
    shop.band(id, f, middle, ro - d * 0.05, -L, L, a - h, a + h)
    shop.band(id, f, ri + d * 0.05, middle, -L, L, b - h, b + h)
    const bar = (coil.bar - 1) * pitch
    const next = bar + pitch
    const half = pitch * 0.46
    const bars = i < 2 && verified.has('rotor.armature') ? 'rotor.commutator/C1' : 'rotor.commutator'
    shop.band(bars, i % 2 ? 'copper' : 'amber', R - 3, R, L + 25, L + 54, bar - half, bar + half)
    shop.band('rotor.mica', 'carbon', R - 3, R, L + 25, L + 54, bar + half, next - half)
    if (!verified.has('rotor.armature')) continue
    bridge(shop, id, f, L, a, b, ri + d * 1.5, ri + d * 0.5, 17, wire, -1)
    shop.pipe(id, f, wire, [
      polar(ri + d * 1.5, a, L),
      polar(ri + d * 1.5, a, L + 8),
      polar(R + 8, bar, L + 17),
      polar(R - 1, bar, L + 25),
    ])
    shop.pipe(id, f, wire, [
      polar(ri + d * 0.5, b, L),
      polar(ri + d * 0.5, b, L + 5),
      polar(R + 12, (b + next) / 2, L + 10),
      polar(R + 4, next, L + 17),
      polar(R - 2, next, L + 25),
    ])
  }
}

function slottedRotor(shop: Shop, g: Geometry, round: boolean, connected: boolean) {
  const L = g.stack / 2,
    n = g.rotorSlots,
    h = g.rotorSlotHalf,
    r = g.rotorR,
    ri = g.rotorSlotR
  shop.band('rotor.core', 'iron', g.shaftR, ri, -L, L)
  const belt = n / g.poles,
    pitch = 360 / g.poles
  if (round && n % (2 * g.poles)) throw new Error('rotor.field 要求关于直轴与交轴对称的槽组')
  const angles = Array.from({ length: n }, (_, i) => {
    if (!round) return (i * 360) / n
    return (Math.floor(i / belt) + 0.25) * pitch + (((i % belt) + 0.5) * 180) / n
  })
  for (const [i, a] of angles.entries()) {
    const b = angles[i + 1] ?? angles[0] + 360
    shop.band('rotor.core', 'steel', ri, r, -L, L, a + h, b - h)
    if (!round) {
      shop.band('rotor.cage.bars', 'amber', ri, r, -L, L, a - h, a + h)
    } else {
      const wedge = (r - ri) * 0.1
      shop.band('rotor.field', 'copper', ri, r - wedge, -L, L, a - h, a + h)
      shop.band('rotor.wedges', 'alloy', r - wedge, r, -L, L, a - h, a + h)
      if (connected && i % belt < belt / 2)
        for (const side of [-1, 1]) {
          const mate = 2 * Math.floor(i / belt) * pitch - a
          const spread = (i % belt) / (belt / 2)
          const rr = ri + (r - ri) * (0.35 + spread * 0.25)
          bridge(shop, 'rotor.field', 'amber', L, a, mate, rr, rr, 9 + 9 * spread, 2, side)
        }
    }
  }
  for (const side of [-1, 1]) {
    if (round)
      shop.band('rotor.bands', 'alloy', r - (r - ri) * 0.13, r, side * (L + 10) - 10, side * (L + 10) + 10)
    else
      shop.band(
        side > 0 ? 'rotor.cage.front' : 'rotor.cage.rear',
        'copper',
        ri,
        r,
        side * (L + 4) - 4,
        side * (L + 4) + 4,
      )
  }
}

/** A verified flag alone cannot establish the return path. Match each actual
 * slot and layer, then compare pairs without relying on coil names or order. */
function connected(entry: Winding | undefined, pattern: Winding): boolean {
  if (!entry?.verified || entry.id !== pattern.id || entry.partId !== pattern.partId) return false
  if (!pattern.sides) return true
  if (!entry.sides || entry.sides.length !== pattern.sides.length) return false
  const slots = new Map(pattern.sides.map((s) => [s.slot + '/' + s.layer, s]))
  const coils = new Map<string, string>()
  for (const side of entry.sides) {
    const key = side.slot + '/' + side.layer
    const expected = slots.get(key)
    if (!expected || side.sign !== expected.sign || !side.coil) return false
    slots.delete(key)
    const match = coils.get(side.coil)
    if (match !== undefined && match !== expected.coil) return false
    coils.set(side.coil, expected.coil)
  }
  return coils.size * 2 === pattern.sides.length
}

export function magnetic(target: Shop, kind: SectionKind, physical: Geometry, windings?: Winding[]) {
  const { g, drawing } = layout(kind, physical)
  const shop = drawing(target)
  const reference = defaultWindings(kind, physical)
  const known = windings ?? []
  const verified = new Set(
    reference
      .filter((w) => {
        const entries = known.filter((entry) => entry.id === w.id)
        return entries.length === 1 && connected(entries[0], w)
      })
      .map((w) => w.partId),
  )
  if (kind === 'dc' || kind === 'sm')
    poles(shop, g, kind === 'dc', verified.has(kind === 'dc' ? 'stator.field' : 'rotor.field'))
  if (kind === 'dc') dcArmature(shop, g, verified)
  else armature(shop, g, reference, verified)
  if (kind === 'im' || kind === 'round') slottedRotor(shop, g, kind === 'round', verified.has('rotor.field'))
}
