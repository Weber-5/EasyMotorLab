import test from 'node:test'
import assert from 'node:assert/strict'
import { builtins, initialInput } from '../src/domain/catalog'
import { convert, numeric } from '../src/domain/units'
import {
  change,
  commit,
  createCase,
  diagnostics,
  discard,
  dirty,
  editWinding,
  patchWires,
  changedKeys,
} from '../src/domain/case'
import { validateWires } from '../src/lab'
const library = builtins()
const sm = library.find((m) => m.kind === 'sm')!
test('unit conversion respects angular, thermal and RMS conventions without evaluating arbitrary expressions', () => {
  assert.equal(convert(1, 'mm', 'm'), 0.001)
  assert.equal(convert(20, '°C', 'K'), 293.15)
  assert.equal(convert(numeric('50π')!, 'rad/s', 'r/min'), 1500)
  assert.equal(convert(numeric('1,500')!, 'r/min', 'rad/s'), 50 * Math.PI)
  assert.ok(Math.abs(convert(50, 'Hz', 'rad/s') - 314.1592653589793) < 1e-10)
  assert.throws(() => convert(50, 'Hz', 'V'))
  for (const input of ['', 'NaN', 'Infinity', '2+3', '1,5', '1e402', '0x20', '--1'])
    assert.equal(numeric(input), undefined)
})
test('atomic drafts preserve zero and failed edits, reject stale updates and equivalent units', () => {
  const c = createCase(sm)
  change(sm, c, 'boreR', '0.072', 'm')
  assert.equal(dirty(c), false)
  change(sm, c, 'sourceA', '0')
  assert.equal(dirty(c), false)
  change(sm, c, 'frequency', '60')
  change(sm, c, 'boreR', '70')
  assert.ok(diagnostics(sm, c).some((e) => e.message.includes('气隙')))
  assert.throws(() => commit(sm, c))
  assert.equal(c.revision, 1)
  assert.equal(c.draft.params.frequency, 60)
  change(sm, c, 'boreR', '')
  assert.equal(c.draft.params.boreR, '')
  assert.throws(() => commit(sm, c))
  change(sm, c, 'boreR', '75')
  assert.deepEqual(changedKeys(c).sort(), ['boreR', 'frequency'])
  commit(sm, c)
  assert.equal(c.revision, 2)
  assert.equal(c.committed.params.boreR, 75)
  assert.throws(() => change(sm, c, 'load', '6', undefined, 1), /修订/)
  discard(c)
  assert.equal(c.revision, 2)
})
test('coil changes are keyed by winding ID, failed terminal edits leave previous input intact', () => {
  const c = createCase(sm)
  const id = c.draft.windings[1].id
  const initial = initialInput(sm)
  editWinding(c, id, { turns: 21 })
  commit(sm, c)
  assert.equal(c.committed.windings[1].turns, 21)
  assert.deepEqual(c.committed.windings[0], initial.windings[0])
  editWinding(c, id, { terminals: ['U1', 'V2'] })
  assert.ok(diagnostics(sm, c).some((d) => d.field === id))
  assert.throws(() => commit(sm, c))
  discard(c)
  assert.deepEqual(c.draft.windings[1].terminals, ['V1', 'V2'])
  change(sm, c, 'slots', 48)
  assert.equal(c.draft.windings[1].sides?.length, 16)
  assert.equal(c.draft.windings[1].turns, 21)
})
test('changing connection updates guided nodes but never overwrites an edited network', () => {
  const c = createCase(sm)
  change(sm, c, 'connection', 'D')
  assert.deepEqual(validateWires(sm, c.draft), [])
  assert.notDeepEqual(c.committed.wires, c.draft.wires)
  const manual = c.draft.wires.slice(1)
  patchWires(c, manual)
  change(sm, c, 'sequence', 'ACB')
  assert.deepEqual(c.draft.wires, manual)
  assert.throws(() => commit(sm, c))
})
