import test from 'node:test'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { project, activate, openReview, shown } from '../src/domain/workspace'
import { change, commit } from '../src/domain/case'
import { machineKey } from '../src/domain/identity'
import { prepare } from '../src/runtime/jobs'
import { archiveField, fieldSelection, matchesFieldPlan } from '../src/field/history'
import { makeEngine } from '../src/field/engine'
import { runField } from '../src/field/compute'
import { fieldReport } from '../src/reports'
import { decodeProject, encodeProject } from '../src/io/project'

test('independent field runs retain different paths through a round trip and replay', async () => {
  const w = project(),
    m = w.library.find((m) => m.kind === 'sm')!,
    s = activate(w, machineKey(m))!
  const engine = await makeEngine(readFileSync(new URL('../src/generated/em_field.wasm', import.meta.url)))
  const solve = (id: string) => {
    archiveField(s)
    const snapshot = prepare(m, s.c, 'field')
    s.runs.push({
      id,
      startedAt: new Date().toISOString(),
      status: 'success',
      snapshot,
      result: { frames: [runField(engine, m.kind, snapshot.input, () => {})] },
    })
  }
  solve('case1')
  const a = {
    kind: 'circle',
    radiusMm: 71.5,
    clockwise: true,
    component: 'Bt',
    count: 36,
    closed: false,
    startDeg: 5,
  } as const
  s.states.field.path = a
  s.states.field.point = 15
  const before = fieldReport(s, 'case1', 0, a)
  change(m, s.c, 'sourceField', 1.5)
  commit(m, s.c)
  solve('case2')
  const b = { ...a, count: 18, component: 'Br', startDeg: 0, clockwise: false }
  s.states.field.path = b
  s.states.field.point = 2
  const d = decodeProject(encodeProject(w)).sessions[w.active!]
  openReview(d, 'case1', 'run')
  assert.equal(shown(d).params.sourceField, 1.2)
  assert.deepEqual(fieldSelection(d, 'case1').path, a)
  assert.equal(fieldSelection(d, 'case1').point, 15)
  assert.deepEqual(fieldReport(d, 'case1', 0).samples, before.samples)
  openReview(d)
  assert.deepEqual(fieldSelection(d, 'case2').path, b)
  assert.deepEqual(d.states.field.path, b)
})
test('a scan only matches its own request and endpoint policy', () => {
  const w = project(),
    m = w.library.find((m) => m.kind === 'sm')!,
    d = activate(w, machineKey(m))!
  const scan = { startDeg: 0, endDeg: 30, stepDeg: 5, includeEnd: true }
  const s = prepare(m, d.c, 'scan', scan)
  assert.equal(matchesFieldPlan(s, { scanning: true }), true)
  assert.equal(matchesFieldPlan(s, { scanning: false }), false)
  assert.equal(matchesFieldPlan(s, { scanning: true, scan: { ...scan, endDeg: 60 } }), false)
  assert.equal(matchesFieldPlan(s, { scanning: true, scan: { ...scan, includeEnd: false } }), false)
  assert.equal(matchesFieldPlan(prepare(m, d.c, 'field'), { scanning: true, scan }), false)
})
