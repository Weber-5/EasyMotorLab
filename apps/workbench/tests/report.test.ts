import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { builtins } from '../src/domain/catalog'
import { openDesk } from '../src/domain/workspace'
import { digest } from '../src/domain/identity'
import { prepare, inputHash } from '../src/runtime/jobs'
import { checkLab, labAction, sample } from '../src/lab'
import { instantiateSteady } from '../src/runtime/steady'
import { makeEngine } from '../src/field/engine'
import { runField, withAngle } from '../src/field/compute'
import type { SectionKind, Run, SteadyResult } from '../src/domain/types'
import { recordGroups, steadyReport, steadyCSV, fieldReport, fieldCSV } from '../src/reports'

const kernel = await instantiateSteady(
  Uint8Array.from(await readFile(new URL('../src/generated/em_web.wasm', import.meta.url))).buffer,
)
const stamp = '2026-01-02T03:04:05.000Z'
const privateText = 'PRIVATE_SENTINEL, =note'
function rows(kind: SectionKind) {
  const machine = builtins().find((m) => m.kind === kind)!
  const desk = openDesk(machine)
  const { lab, c } = desk
  if (kind === 'dc') {
    c.committed.params.load = 0
    c.draft.params.load = 0
  }
  const snapshot = prepare(machine, c, 'steady')
  const run: Run<SteadyResult> = {
    id: 'generated-1',
    snapshot,
    status: 'success',
    startedAt: stamp,
    endedAt: stamp,
    result: kernel(machine.family, kind, snapshot.input),
  }
  const ctx = { machine, lab, input: c.committed, dirty: false, run }
  lab.prediction = privateText
  assert.deepEqual(checkLab(ctx), [])
  assert.ok(labAction(ctx, 'start'))
  assert.ok(sample(ctx, 'req1', stamp, privateText)?.valid)
  assert.ok(sample(ctx, 'req2', stamp, '=2+3')?.valid)
  ctx.run = {
    ...run,
    id: 'generated-2',
    status: 'failed',
    result: undefined,
    error: { code: 'NO_STEADY_POINT', field: 'load', message: privateText },
  }
  assert.equal(sample(ctx, 'req3', stamp, '')?.valid, false)
  return desk
}

test('all families keep complete, full precision, ordered trials, failed attempts and independent raw values', () => {
  for (const kind of ['dc', 'im', 'sm', 'round', 'transformer'] as const) {
    const d = rows(kind)
    const first = d.lab.records[0]
    first.run.result!.notes.push(privateText)
    first.assumptions.push(privateText)
    first.run.snapshot.caseName = privateText
    first.quantities.current.label = privateText
    const report = steadyReport(d)
    assert.equal(recordGroups(d).length, 1)
    assert.equal(report.records.length, 3)
    assert.equal(report.records[0].runId, report.records[1].runId)
    assert.notEqual(report.records[0].sampleId, report.records[1].sampleId)
    assert.equal(report.records[0].values!.current, first.run.result!.values.current)
    assert.equal(report.records[2].values, null)
    assert.ok(report.records[2].reason.includes('无合格'))
    assert.ok(!JSON.stringify(report).includes(privateText))
    assert.ok(!steadyCSV(report).includes(privateText))
    assert.equal(steadyReport(d, [first.id]).records.length, 1)
    if (kind === 'dc') assert.equal(report.records[0].values!.shaftPower, 0)
    else assert.deepEqual(report.records[0].vectors!.I, first.run.result!.vectors.I)
    if (kind === 'sm') assert.ok(!JSON.stringify(report).includes('sourceField'))
  }
})
test('CSV quotes multiline notes and guards formula prefixes only after explicit opt in', () => {
  const d = rows('dc')
  const report = steadyReport(d)
  const annotated = steadyCSV(
    report,
    new Map([
      [1, '汉字，"quoted",\r\n第二行'],
      [2, ' \t=1+2'],
      [3, '@call'],
    ]),
  )
  assert.ok(annotated.includes('"汉字，""quoted"",\r\n第二行"'))
  assert.ok(annotated.includes('"\' \t=1+2"'))
  assert.ok(annotated.includes('"\'@call"'))
  assert.ok(annotated.includes('轴输出 [W]'))
  assert.ok(!steadyCSV(report).includes('=2+3'))
})
test('private device content, arbitrary identifiers and unrecognized metadata stay out of both formats', () => {
  const d = rows('sm')
  d.machine.id = privateText
  d.machine.revision = privateText
  d.machine.name = privateText
  d.machine.source = privateText
  d.machine.assumptions.push(privateText)
  const row = d.lab.records[0]
  const s = row.run.snapshot
  row.run.id = row.runId = privateText
  s.machineId = d.machine.id
  s.machineRevision = d.machine.revision
  s.definitionHash = digest(d.machine)
  s.input.params['sourceSecret'] = privateText
  s.input.windings[0].note = privateText
  row.run.result!.values[privateText] = 4
  s.digest = inputHash(s)
  const report = steadyReport(d, [row.id])
  assert.equal(report.machine.origin, 'local-anonymous')
  assert.ok(!JSON.stringify(report).includes(privateText))
  assert.ok(!steadyCSV(report).includes(privateText))
})
test('historical solver versions are explicit, selection refuses changed and cross-domain snapshots', () => {
  const d = rows('sm')
  const row = d.lab.records[0]
  row.run.snapshot.model = 'em-steady.rms.0'
  row.run.snapshot.digest = inputHash(row.run.snapshot)
  assert.equal(steadyReport(d, [row.id]).records[0].solver, 'em-steady.rms.0')
  assert.equal(recordGroups(d).length, 2)
  row.run.snapshot.input.params.field = 1.57
  assert.throws(() => steadyReport(d))
  row.run.snapshot.analysis = 'field'
  row.run.snapshot.digest = inputHash(row.run.snapshot)
  assert.throws(() => steadyReport(d))
})
test('historical field export is a separate, explicit path with no load values, raw samples or mesh labels cannot inject text', async () => {
  const d = rows('sm')
  const solve = await makeEngine(
    await readFile(new URL('../../../target/wasm32-unknown-unknown/release/em_field.wasm', import.meta.url)),
  )
  const scan = { startDeg: 0, endDeg: 4, stepDeg: 2, includeEnd: false }
  const snapshot = prepare(d.machine, d.c, 'scan', scan)
  const frames = [0, 2].map((angle) => runField(solve, 'sm', withAngle(snapshot.input, angle), () => {}))
  frames[1].zones[0].label = privateText
  d.runs.push({
    snapshot,
    id: 'field-id',
    status: 'success',
    startedAt: stamp,
    endedAt: stamp,
    result: { frames, scan },
  })
  const report = fieldReport(d, 'field-id', 1)
  assert.equal(report.frameIndex, 1)
  assert.equal(report.angleDeg, 2)
  assert.equal(report.analysis, 'scan')
  assert.ok(report.samples.length > 100)
  assert.ok(!JSON.stringify(report).includes('shaftPower'))
  assert.ok(!JSON.stringify(report).includes(privateText))
  assert.ok(!fieldCSV(report).includes(privateText))
  assert.throws(() => fieldReport(d, 'field-id', 3))
  assert.throws(() => fieldReport(d, d.lab.records[0].runId, 0))
  const zone = frames[1].zones.find((z) => z.amp !== 0)!
  zone.amp *= 2
  assert.throws(() => fieldReport(d, 'field-id', 1))
})
