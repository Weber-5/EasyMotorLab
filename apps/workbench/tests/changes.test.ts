import test from 'node:test'
import assert from 'node:assert/strict'
import { activate, edit, project, type Desk } from '../src/domain/workspace'
import { commit, discard, editWinding } from '../src/domain/case'
import { machineKey } from '../src/domain/identity'
import { projectStamp } from '../src/io/changes'
import { prepare } from '../src/runtime/jobs'

function initial() {
  const work = project()
  const saved = projectStamp(work)
  const machine = work.library.find((m) => m.kind === 'sm')!
  const d = activate(work, machineKey(machine))!
  return { work, saved, d }
}

test('opening, inspecting a second device and restoring an edit do not ask to discard work', () => {
  const { work, saved, d } = initial()
  activate(work, machineKey(work.library.find((m) => m.kind === 'dc')!))
  d.states.assembly.view = { yaw: 90 }
  d.view = 'lab'
  d.states.lab.pane = 'settings'
  d.states.field.point = 45
  work.digits = 5
  work.fallback = true
  assert.equal(projectStamp(work), saved)
  edit(d, 'field', 1.3)
  assert.notEqual(projectStamp(work), saved)
  discard(d.c)
  assert.equal(projectStamp(work), saved)
})

test('each local draft, meter, answer, position plan and pending calculation protects the project on exit', () => {
  for (const change of [
    (d: Desk) => (d.c.name = '分组一'),
    (d: Desk) => (d.lab.prediction = '先减小'),
    (d: Desk) => (d.lab.ranges.field = 10),
    (d: Desk) => d.lab.unlocked.push('load'),
    (d: Desk) => (d.states.lab.note = '本次备注'),
    (d: Desk) => (d.states.field.scan = { startDeg: 2, endDeg: 20, stepDeg: 5, includeEnd: true }),
    (d: Desk) => (d.states.field.path = { radiusMm: 72 }),
    (d: Desk) => editWinding(d.c, d.c.draft.windings[1].id, { turns: 543 }),
    (d: Desk) =>
      d.runs.push({
        id: 'one',
        status: 'queued',
        snapshot: prepare(d.machine, d.c, 'steady'),
        startedAt: new Date().toISOString(),
      }),
  ]) {
    const { work, saved, d } = initial()
    change(d)
    assert.notEqual(projectStamp(work), saved, change.toString())
  }
})

test('a completed write may acknowledge only the project captured before its asynchronous file dialog', () => {
  const { work, saved, d } = initial()
  edit(d, 'field', 1.4)
  const atDialog = projectStamp(work)
  assert.notEqual(atDialog, saved)
  assert.ok(commit(d.machine, d.c))
  const committed = projectStamp(work)
  assert.notEqual(committed, atDialog)
  assert.notEqual(committed, saved)
  edit(d, 'field', 1.5)
  assert.notEqual(projectStamp(work), committed)
  discard(d.c)
  assert.equal(projectStamp(work), committed)
})
