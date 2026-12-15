import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { makeEngine } from '../src/field/engine'
import { runField } from '../src/field/compute'
import { defaultWindings } from '../src/assembly'
import { fieldDefaults, defaultGeometry } from '../src/field'
import { defaultPath, samplePath, radialPeak, comparePeak, parseCircle, locate } from '../src/field/sampling'
import { compatible } from '../src/field/calibration'
import type { SectionKind } from '../src/domain/types'

const read = (name: string) => readFileSync(new URL('../../../' + name, import.meta.url))
const engine = () => makeEngine(read('target/wasm32-unknown-unknown/release/em_field.wasm'))
function fixture(kind: SectionKind) {
  const params = { ...defaultGeometry(kind), ...fieldDefaults(kind) }
  return { params, windings: defaultWindings(kind, params), wires: [] }
}

test('stationary path, nearest cell interpolation, reversal and outside-domain gaps', async () => {
  const input = fixture('transformer')
  const frame = runField(await engine(), 'transformer', input, () => {})
  const path = defaultPath(frame, input.params)
  if (path.kind !== 'line') throw new Error()
  const samples = samplePath(frame, path)
  const inverse = samplePath(frame, { ...path, points: [...path.points].reverse() })
  assert.ok(samples.every((s) => s.value !== null))
  assert.ok(samples.some((s) => Math.abs(s.value!) > 1e-5))
  assert.ok(Math.abs(inverse[0].value! - samples.at(-1)!.value!) < 1e-10)
  const outside = samplePath(frame, {
    ...path,
    points: [
      [0, 0],
      [2000, 2000],
    ],
  })
  assert.equal(outside.at(-1)!.value, null)
  assert.equal(outside.at(-1)!.az, null)
  assert.throws(() =>
    samplePath(frame, {
      ...path,
      points: [
        [0, 0],
        [0, 0],
      ],
    }),
  )
  for (let n = 0; n < frame.az.length; n += 11) {
    const at = locate(frame, frame.xy[2 * n] * 1000, frame.xy[2 * n + 1] * 1000)
    assert.ok(at && Math.abs(at.az - frame.az[n]) < 1e-11)
  }
})

test('reference denominator, direction, closure and pointwise polar reconstruction', async () => {
  const input = fixture('sm')
  const frame = runField(await engine(), 'sm', input, () => {})
  const path = defaultPath(frame, input.params)
  if (path.kind !== 'circle') throw new Error()
  const samples = samplePath(frame, path)
  const cw = samplePath(frame, { ...path, clockwise: true, closed: true })
  const p = radialPeak(samples, path, 2)
  assert.ok(Math.abs(p - 0.55181) < 1e-5)
  assert.ok(Math.abs(p - radialPeak(cw, { ...path, clockwise: true, closed: true }, 2)) < 1e-10)
  const tangent = samplePath(frame, { ...path, component: 'Bt' })
  const reverse = samplePath(frame, { ...path, component: 'Bt', clockwise: true })
  assert.equal(tangent[0].value, -reverse[0].value!)
  assert.equal(comparePeak(0.5, 0).relative, null)
  assert.ok(compatible('sm', input, path))
  assert.ok(!compatible('sm', input, { ...path, radiusMm: 70 }))
  input.params.sourceField = 1.19
  assert.ok(!compatible('sm', input, path))
  for (let n = 1; n < frame.az.length; n += 17) {
    const at = locate(frame, frame.xy[2 * n] * 1000, frame.xy[2 * n + 1] * 1000)
    assert.ok(at && Math.abs(at.az - frame.az[n]) < 1e-11)
  }
})

test('sixfold mesh: mid-gap harmonic agrees with independently stored TRI3 and two FEMM CSVs', async () => {
  const input = fixture('sm')
  input.params.refinement = 6
  const frame = runField(await engine(), 'sm', input, () => {})
  assert.equal(frame.tri.length / 3, 351648)
  const path = defaultPath(frame, input.params)
  if (path.kind !== 'circle') throw new Error()
  const local = radialPeak(samplePath(frame, path), path, 2)
  assert.ok(Math.abs(local - 0.5742098487790034) < 1e-8)
  for (const [key, expected] of [
    ['', 0.579962],
    ['-fine', 0.580741],
  ] as const) {
    const reference = parseCircle(
      read('tests/fixtures/femm-rotor' + key + '-4.2.csv').toString(),
      path.radiusMm,
      2,
    )
    const difference = comparePeak(local, reference.peak)
    console.log({
      key,
      local,
      ref: reference.peak,
      percentage: difference.relative! * 100,
      ms: frame.durationMs,
      residual: frame.residual,
    })
    assert.ok(Math.abs(reference.peak - expected) < 1e-6)
    if (key) assert.ok(Math.abs(difference.relative! * 100 - 1.12) < 0.005)
  }
})

test('record preserves input identity and selected frame with original samples', async () => {
  const { fieldRecord, sampleCSV } = await import('../src/field/record')
  const input = fixture('sm')
  const frame = runField(await engine(), 'sm', input, () => {})
  const run = {
    id: 'field-test',
    status: 'success',
    snapshot: { digest: 'digest', machineId: 'synthetic', model: 'test', input },
    result: { frames: [frame] },
  } as any
  const record = fieldRecord(run, {})
  assert.ok(record)
  assert.equal(record.samples.length, 288)
  assert.equal(record.mesh.triangles, 38880)
  const csv = sampleCSV(record)
  assert.ok(csv.includes('field-test') && csv.includes(String(record.samples[0].az)))
  run.status = 'cancelled'
  assert.equal(fieldRecord(run, {}), undefined)
})

test('malformed path metadata and invalid reference coordinates must not silently project', async () => {
  const input = fixture('round')
  const f = runField(await engine(), 'round', input, () => {})
  const path = defaultPath(f, input.params)
  if (path.kind !== 'circle') throw new Error()
  assert.throws(() => samplePath(f, { ...path, clockwise: 0 as any }))
  assert.throws(() => samplePath(f, { ...path, closed: 2 as any }))
  assert.throws(() => parseCircle('angle_deg,az_Wb_per_m\n0,1\nx,1\n240,0', 50, 1))
})
