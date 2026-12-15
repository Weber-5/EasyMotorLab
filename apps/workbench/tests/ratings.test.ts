import { test } from 'node:test'
import assert from 'node:assert/strict'
import { builtins } from '../src/domain/catalog'
import { ratingDefinitions } from '../src/domain/ratings'
import { quantities } from '../src/electrical'
import { ratingsFor, suggestedRanges, labTask } from '../src/lab'

test('nameplate definitions distinguish motor shaft power, rated line current and transformer VA from meter readings', () => {
  for (const machine of builtins()) {
    const definitions = ratingDefinitions(machine.family)
    const measures = quantities(machine.kind)
    for (const k of [...Object.keys(machine.ratings), ...labTask(machine).instruments]) {
      assert.ok(definitions[k]?.label && definitions[k].unit, k)
    }
    assert.equal(measures.power.unit, 'W')
    if (machine.family === 'tx') {
      assert.deepEqual(definitions.power, { label: '额定容量', unit: 'VA' })
      assert.match(definitions.current.label, /高压/)
      assert.match(definitions.lvCurrent.label, /低压/)
    } else {
      assert.deepEqual(definitions.power, { label: '额定轴功率', unit: 'W' })
      assert.notEqual(definitions.power.label, measures.power.label)
      if (machine.family !== 'dc') {
        assert.match(definitions.current.label, /线电流/)
        assert.match(measures.current.label, /相电流/)
        assert.deepEqual(definitions.lineCurrent, definitions.current)
      }
    }
  }
})

test('changing transformer supply selects actual winding ratings and new ranges without touching historical settings', () => {
  const tx = builtins().find((m) => m.family === 'tx')!
  const before = structuredClone(tx.ratings)
  const hv = { ...tx.defaults, supply: 'hv' }
  const lv = { ...tx.defaults, supply: 'lv' }
  const historical = suggestedRanges(tx, hv)
  const primary = ratingsFor(tx, lv)
  assert.equal(primary.voltage, 110)
  assert.equal(primary.current, 1000 / 110)
  assert.equal(primary.power, 1000)
  assert.deepEqual(suggestedRanges(tx, lv), { voltage: 165, current: 18.2, power: 2000 })
  assert.deepEqual(historical, { voltage: 330, current: 9.1, power: 2000 })
  assert.deepEqual(tx.ratings, before)
  assert.deepEqual(ratingDefinitions('tx', 'lv').current, ratingDefinitions('tx').lvCurrent)
  assert.deepEqual(ratingDefinitions('tx', 'lv').voltage, ratingDefinitions('tx').lvVoltage)
  assert.deepEqual(ratingDefinitions('tx', 'hv').voltage, ratingDefinitions('tx').voltage)
})
