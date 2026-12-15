import test from 'node:test'
import assert from 'node:assert/strict'
import { builtins } from '../src/domain/catalog'
import { machineKey } from '../src/domain/identity'
import {
  activate,
  project,
  openReview,
  edit,
  shown,
  choosePart,
  link,
  available,
  type Workspace,
} from '../src/domain/workspace'
import { checkLab, labAction } from '../src/lab'
import { dirty } from '../src/domain/case'

test('each machine is first, switching can be cancelled and state never bleeds into another family', () => {
  for (const m of builtins()) {
    const w = project()
    const start = activate(w, machineKey(m))
    assert.ok(start)
    assert.equal(w.active, machineKey(m))
    assert.equal(start.view, 'assembly')
    choosePart(start, { kind: 'part', id: m.parts[0].id })
    start.states.assembly.zoom = 2
    start.view = 'lab'
    edit(start, 'voltage', 999)
    assert.ok(dirty(start.c))
    const other = machineKey(w.library.find((x) => x.family !== m.family)!)
    assert.equal(activate(w, other), undefined)
    assert.equal(w.active, machineKey(m))
    const next = activate(w, other, 'keep')!
    assert.equal(next.selection, undefined)
    assert.notEqual(shown(next).params.voltage, 999)
    const returned = activate(w, machineKey(m))!
    assert.equal(returned.states.assembly.zoom, 2)
    assert.equal(returned.selection?.id, m.parts[0].id)
    assert.equal(returned.view, 'lab')
    assert.equal(shown(returned).params.voltage, 999)
  }
})
test('empty and stale catalog references leave current session untouched', () => {
  const blank = project([])
  assert.equal(available(blank).length, 0)
  assert.throws(() => activate(blank, 'unknown@r1'), /设备/)
  assert.equal(blank.active, undefined)
})
test('locks apply to all views and changing views never overrides a selected part', () => {
  const w = project(),
    s = activate(w, machineKey(w.library.find((m) => m.kind === 'sm')!))!
  const ctx = { lab: s.lab, machine: s.machine, dirty: false, input: s.c.committed }
  assert.deepEqual(checkLab(ctx), [])
  assert.ok(labAction(ctx, 'start'))
  s.view = 'electrical'
  assert.throws(() => edit(s, 'load', 18), /锁定/)
  edit(s, 'field', 1.5)
  assert.equal(shown(s).params.field, 1.5)
  choosePart(s, { kind: 'element', id: 'rf' })
  assert.ok(link(s).parts.includes('rotor.field'))
  assert.throws(() => openReview(s, 'missing'))
})
