import test from 'node:test'
import assert from 'node:assert/strict'
import {
  electricalDefaults,
  electricalFields,
  quantities,
  elements,
  validateElectrical,
} from '../src/electrical/index'
import type { Input, SectionKind, Winding } from '../src/domain/types'

function point(kind: SectionKind): Input {
  const winding = (side: 'lv' | 'hv', terminals: string[]) =>
    ({ side, sign: 1, turns: side === 'lv' ? 220 : 440, terminals }) as Winding
  return {
    params: { ...electricalDefaults(kind), poles: kind === 'round' ? 2 : 4 },
    windings: [winding('lv', ['X1', 'X2']), winding('hv', ['H1', 'H2'])],
    wires: [],
  }
}

test('every editable field has a unique value, unit and label', () => {
  for (const kind of ['dc', 'im', 'sm', 'round', 'transformer'] as const) {
    const fields = electricalFields(kind)
    const defaults = electricalDefaults(kind)
    assert.deepEqual(fields.map((f) => f.key).sort(), Object.keys(defaults).sort())
    assert.deepEqual(validateElectrical(kind, point(kind)), [])
    for (const f of fields) assert.ok(f.label && (f.options?.length || f.unit))
    const metadata = quantities(kind)
    for (const key of ['voltage', 'current', 'power', 'balanceError', 'kvlError', 'kclError']) {
      assert.ok(metadata[key].unit && metadata[key].direction)
    }
    assert.equal(Boolean(metadata.load), kind !== 'transformer')
    assert.equal(Boolean(metadata.reactive), kind !== 'dc')
    assert.equal(elements(kind).includes('xd'), kind === 'sm')
    assert.equal(elements(kind).includes('xs'), kind === 'round')
  }
})

test('zero, invalid and disconnected fields remain distinct', () => {
  const dc = point('dc')
  dc.params.load = 0
  dc.params.fieldVoltage = ''
  assert.ok(validateElectrical('dc', dc).find((d) => d.field === 'fieldVoltage'))
  dc.params.excitation = 'shunt'
  assert.deepEqual(validateElectrical('dc', dc), [])
  const im = point('im')
  im.params.given = 'speed'
  im.params.speed = 1500
  assert.deepEqual(validateElectrical('im', im), [])
  im.params.speed = 1501
  assert.ok(validateElectrical('im', im).find((d) => d.field === 'speed'))
  const tx = point('transformer')
  tx.windings[0].sign = -1
  assert.ok(validateElectrical('transformer', tx).find((d) => d.field === 'windings'))
  tx.windings[0].terminals.reverse()
  assert.deepEqual(validateElectrical('transformer', tx), [])
  tx.windings[0].terminals.pop()
  assert.ok(validateElectrical('transformer', tx).find((d) => d.field === 'windings'))
  const sm = point('sm')
  sm.params.xd = 15
  assert.ok(validateElectrical('sm', sm).find((d) => d.field === 'xq'))
})
