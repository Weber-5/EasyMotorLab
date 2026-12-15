import { test } from 'node:test'
import assert from 'node:assert/strict'
import { builtins, inspect } from '../src/domain/catalog'
import { diagnostics, change, commit, createCase } from '../src/domain/case'
import { prepare } from '../src/runtime/jobs'
test('missing field materials disable quantitative field work, preserve the separate steady course', () => {
  const m = builtins().find((m) => m.kind === 'im')!
  delete m.defaults.muIron
  const c = createCase(m)
  assert.match(inspect(m).restricted.field!, /muIron/)
  assert.throws(() => prepare(m, c, 'field'), /muIron/)
  assert.deepEqual(diagnostics(m, c), [])
  change(m, c, 'load', 8)
  commit(m, c)
  assert.equal(prepare(m, c, 'steady').input.params.load, 8)
})
test('a missing circuit coefficient cannot block the supplied-current field or be silently defaulted', () => {
  const m = builtins().find((m) => m.kind === 'sm')!
  delete m.defaults.ra
  const c = createCase(m)
  assert.match(inspect(m).restricted.lab!, /ra/)
  assert.throws(() => prepare(m, c, 'steady'), /ra/)
  change(m, c, 'sourceField', 1.8)
  commit(m, c)
  assert.equal(prepare(m, c, 'field').input.params.sourceField, 1.8)
})
