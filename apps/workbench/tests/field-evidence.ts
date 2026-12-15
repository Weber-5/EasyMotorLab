/** Development-only: recompute static field evidence. No runtime module imports this file. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { strict as assert } from 'node:assert'
import { builtins, initialInput } from '../src/domain/catalog'
import { digestBytes } from '../src/domain/identity'
import { makeEngine } from '../src/field/engine'
import { runField } from '../src/field/compute'
import { defaultPath, radialPeak, samplePath } from '../src/field/sampling'
import { fieldFields, validateField } from '../src/field/parameters'

const out = resolve(process.argv[2] ?? '../../output/field-evidence')
mkdirSync(out, { recursive: true })
const wasm = readFileSync(new URL('../src/generated/em_field.wasm', import.meta.url))
const solve = await makeEngine(wasm)
const results = []
for (const { id, revision, kind, ...rest } of builtins()) {
  const machine = { id, revision, kind, ...rest }
  const input = initialInput(machine)
  const frame = runField(solve, kind, input, () => {})
  const path = defaultPath(frame, input.params)
  const samples = samplePath(frame, path)
  const header = [
    'station_' + (frame.polar ? 'deg' : 'mm'),
    'x_mm',
    'y_mm',
    'Az_Wb_per_m',
    'Bx_T',
    'By_T',
    path.component + '_T',
    'cell',
    'region',
  ]
  const rows = samples.map((v) => [
    v.station,
    v.xMm,
    v.yMm,
    v.az,
    v.bx,
    v.by,
    v.value,
    v.cell,
    frame.zones[v.tag!].id,
  ])
  assert.ok(samples.every((v) => Number.isFinite(v.value)))
  assert.ok(frame.residual <= 1e-8)
  const csv = [header, ...rows].map((row) => row.join(',')).join('\n') + '\n'
  writeFileSync(resolve(out, kind + '.csv'), csv)
  const change = frame.polar ? { boreR: input.params.rotorR } : { windowWidth: input.params.lvWidth }
  const bad = { ...input, params: { ...input.params, ...change } }
  const rejected = validateField(kind, bad)
  assert.ok(rejected.length)
  assert.throws(() => runField(solve, kind, bad, () => {}))
  results.push({
    id,
    revision,
    kind,
    parameters: Object.fromEntries(fieldFields(kind).map((p) => [p.key, input.params[p.key]])),
    windings: input.windings.map(({ id, turns, sign }) => ({ id, turns, sign })),
    elements: frame.tags.length,
    nodes: frame.az.length,
    boundary: frame.boundary,
    relativeResidual: frame.residual,
    path,
    samples: samples.length,
    peakT: path.kind === 'circle' ? radialPeak(samples, path, Number(input.params.poles) / 2) : undefined,
    file: kind + '.csv',
    csvSha256: digestBytes(new TextEncoder().encode(csv)),
    invalidEdit: change,
    rejected,
  })
  console.log(kind, frame.tags.length, samples.length, frame.residual)
}
writeFileSync(
  resolve(out, 'sections.json'),
  JSON.stringify({ wasmSha256: digestBytes(wasm), results }, null, 2) + '\n',
)
