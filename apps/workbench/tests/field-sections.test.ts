import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { defaultWindings } from '../src/assembly'
import {
  fieldDefaults,
  defaultGeometry,
  validateField,
  scanAngles,
  withAngle,
  fieldRegions,
} from '../src/field'
import { makeEngine } from '../src/field/engine'
import { runField } from '../src/field/compute'
import { makeSection } from '../src/field/section'
import type { Input, SectionKind } from '../src/domain/types'

const binary = readFileSync(
  new URL('../../../target/wasm32-unknown-unknown/release/em_field.wasm', import.meta.url),
)
function fixture(kind: SectionKind): Input {
  const params = { ...defaultGeometry(kind), ...fieldDefaults(kind) }
  return { params, windings: defaultWindings(kind, params), wires: [] }
}
const kinds = ['dc', 'im', 'round', 'sm', 'transformer'] as const
for (const kind of kinds)
  test(kind + ' physical regions, integral currents and invalid edits', async () => {
    const solve = await makeEngine(binary)
    const input = fixture(kind)
    assert.deepEqual(validateField(kind, input), [])
    const section = makeSection(kind, input)
    for (const id of fieldRegions(kind))
      assert.ok(
        section.zones.some((z) => z.id === id),
        id,
      )
    const a = runField(solve, kind, input, () => {})
    assert.ok(a.residual < 1e-8)
    assert.ok(a.currents.some((i) => i > 0))
    assert.ok(Math.abs(a.currents.reduce((a, b) => a + b, 0)) < 1e-8)
    a.currents.forEach((i, n) => assert.ok(Math.abs(i - a.zones[n].amp) < 1e-7))
    if (kind === 'sm') {
      assert.equal(a.tri.length / 3, 38880)
      assert.equal(a.zones.filter((z) => Math.abs(z.amp) === 720).length, 8)
    }
    const power = kind === 'transformer' ? 'sourceHV' : kind === 'im' ? 'sourceA' : 'sourceField'
    input.params[power] = Number(input.params[power]) * 1.3
    const b = runField(solve, kind, input, () => {})
    assert.ok(b.reused)
    assert.notDeepEqual(a.b, b.b)
    input.params[power] = ''
    assert.ok(validateField(kind, input).some((d) => d.field === power))
    assert.throws(() => runField(solve, kind, input, () => {}))
    const invalid = fixture(kind)
    const key = kind === 'transformer' ? 'windowWidth' : 'boreR'
    invalid.params[key] = kind === 'transformer' ? 20 : invalid.params.rotorR
    assert.ok(validateField(kind, invalid).length)
    assert.throws(() => runField(solve, kind, invalid, () => {}))
    const bad = fixture(kind)
    bad.windings[0].sign = 0 as 1
    assert.ok(validateField(kind, bad).length)
    const missing = fixture(kind)
    delete missing.params.muIron
    assert.ok(validateField(kind, missing).length)
  })

test('inclusive, exclusive, descending, invalid and excessive angle scans', async () => {
  const input = fixture('sm')
  const scan = { startDeg: 5, endDeg: -5, stepDeg: -5, includeEnd: true }
  assert.deepEqual(scanAngles('sm', input.params, scan), [5, 0, -5])
  assert.deepEqual(scanAngles('sm', input.params, { ...scan, includeEnd: false }), [5, 0])
  for (const bad of [0, 5, -0.00001, Infinity])
    assert.throws(() => scanAngles('sm', input.params, { ...scan, stepDeg: bad }))
  assert.throws(() => scanAngles('transformer', fixture('transformer').params, scan))
  assert.equal(withAngle(input, 5).params.angleDeg, 5)
  assert.equal(input.params.angleDeg, 0)
  const solve = await makeEngine(binary)
  for (const kind of ['sm', 'round'] as const) {
    const fields = scanAngles(kind, input.params, scan).map((a) =>
      runField(solve, kind, withAngle(fixture(kind), a), () => {}),
    )
    assert.equal(fields[0].electricalDeg, kind === 'sm' ? 10 : 5)
    assert.notDeepEqual(fields[0].b, fields[1].b)
    const independent = runField(await makeEngine(binary), kind, fixture(kind), () => {})
    assert.deepEqual(fields[1].az, independent.az)
  }
})

test('malformed connections, cells and material assignments are rejected before the solver', () => {
  for (const change of [
    (i: Input) => {
      i.windings[0].regionId = 'rotor.core'
    },
    (i: Input) => {
      i.windings[0].phase = 'B'
    },
    (i: Input) => {
      i.windings[0].sides![0].slot = 7
    },
    (i: Input) => {
      i.windings[0].sides![0].sign = -1
    },
    (i: Input) => {
      i.windings[0].terminals = []
    },
    (i: Input) => {
      i.windings.push({ ...i.windings[0], id: 'unknown' })
    },
    (i: Input) => {
      i.params.poles = 5
    },
    (i: Input) => {
      i.params.slotHalf = 5
    },
    (i: Input) => {
      i.params.wireArea = 300
    },
    (i: Input) => {
      i.params.muIron = 0
    },
    (i: Input) => {
      i.params.coilInnerR = 60
    },
  ]) {
    const input = fixture('sm')
    change(input)
    assert.ok(validateField('sm', input).length > 0)
    assert.throws(() => makeSection('sm', input))
  }
  const tx = fixture('transformer')
  tx.windings[0].side = 'lv'
  assert.ok(validateField('transformer', tx).length)
  const clearance = fixture('transformer')
  clearance.params.yokeHeight = 1
  assert.ok(validateField('transformer', clearance).some((d) => d.field === 'yokeHeight'))
})

test('stack depth change expires factorization even where the per-length equation is unchanged', async () => {
  const solve = await makeEngine(binary)
  const input = fixture('im')
  const trial = () => runField(solve, 'im', input, () => {})
  const first = trial()
  input.params.stack = 133
  const second = trial()
  assert.equal(second.reused, false)
  assert.deepEqual(second.b, first.b)
})

test('non-default slot counts, pole counts, fractional spans, angles, source reversal and alternate windows', async () => {
  const changes: Record<SectionKind, Record<string, number>> = {
    dc: { poles: 6, slots: 36, shoeHalf: 26.4, coilHalf: 22.1, slotHalf: 2.2 },
    sm: { poles: 6, slots: 54, shoeHalf: 26.4, coilHalf: 21.1, neckHalf: 8.7, slotHalf: 1.75 },
    im: { poles: 6, slots: 54, rotorSlots: 32, slotHalf: 1.9 },
    round: { poles: 4, slots: 48, rotorSlots: 16, rotorSlotHalf: 4.2 },
    transformer: { windowWidth: 38.5, returnWidth: 24, windowHeight: 110, sourceLV: -0.06 },
  }
  const solve = await makeEngine(binary)
  for (const kind of kinds) {
    const input = fixture(kind)
    Object.assign(input.params, changes[kind], { wireArea: 0.2, refinement: 1, muIron: 1300 })
    if (kind !== 'transformer') Object.assign(input.params, { angleDeg: -3.141, electricalZeroDeg: 12 })
    input.windings = defaultWindings(kind, input.params)
    const first = runField(solve, kind, input, () => {})
    assert.ok(first.residual < 1e-8)
    if (kind !== 'transformer')
      assert.equal(first.electricalDeg, (-3.141 * Number(input.params.poles)) / 2 + 12)
    for (const key in input.params)
      if (key.startsWith('source') && key !== 'sourceCage') input.params[key] = -Number(input.params[key])
    if (kind === 'im') input.params.cagePhaseDeg = 180
    const reversed = runField(solve, kind, input, () => {})
    assert.ok(reversed.reused)
    assert.ok(first.b.every((b, i) => Math.abs(b + reversed.b[i]) < 1e-9))
  }
})
