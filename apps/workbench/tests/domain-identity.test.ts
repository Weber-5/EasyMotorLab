import test from 'node:test'
import assert from 'node:assert/strict'
import { digest, machineKey, lookup } from '../src/domain/identity'
import type { Machine } from '../src/domain/types'

test('same name, multiple revisions and shuffled library keep independent identities', () => {
  const library = ['dc', 'im', 'sm', 'tx', 'dc'].map(
    (family, i) => ({ id: family + '.' + i, name: '同名样机', family, revision: 'r1' }) as Machine,
  )
  const next = { ...library[0], revision: 'r2' }
  for (const device of [...library, next]) {
    assert.equal(lookup([next, ...library].reverse(), machineKey(device)), device)
  }
  assert.equal(lookup([], machineKey(next)), undefined)
  assert.equal(lookup(library, machineKey(next)), undefined)
  assert.throws(() => lookup([...library, { ...library[0], name: '冲突' }], machineKey(library[0])), /冲突/)
})

test('canonical digest sorts keys, distinguishes physical zero, and refuses nonfinite values', () => {
  assert.equal(digest({ a: { x: 2, y: 'Δ' }, b: 1 }), digest({ b: 1, a: { y: 'Δ', x: 2 } }))
  assert.notEqual(digest({ current: 0 }), digest({}))
  assert.notEqual(digest({ sequence: 'ACB' }), digest({ sequence: 'ABC' }))
  assert.throws(() => digest({ x: NaN }))
})
