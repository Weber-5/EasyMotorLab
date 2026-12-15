import { test } from 'node:test'
import assert from 'node:assert/strict'
import { defaultGeometry, phaseBelt } from '../src/field/geometry.ts'

test('integral slot phase belts have opposite return sides one pole pitch away', () => {
  for (const [slots, poles] of [
    [36, 4],
    [36, 2],
    [24, 4],
    [72, 8],
  ]) {
    for (let slot = 1; slot <= slots; slot++) {
      const side = phaseBelt(slot, slots, poles)
      const back = phaseBelt(((slot - 1 + slots / poles) % slots) + 1, slots, poles)
      assert.equal(side.sign, -back.sign)
      assert.equal(side.phase, back.phase)
    }
  }
  assert.throws(() => phaseBelt(0, 36, 4))
  assert.throws(() => phaseBelt(1, 28, 4))
})

test('independent drawing defaults distinguish stationary and rotating sections', () => {
  let a = defaultGeometry('sm')
  assert.equal(a.boreR - a.rotorR, 1)
  a.boreR = 8
  assert.equal(defaultGeometry('sm').boreR, 72)
  assert.equal(defaultGeometry('transformer').rotorR, undefined)
  assert.equal(defaultGeometry('round').poles, 2)
  assert.equal(defaultGeometry('im').rotorSlots, 28)
  assert.equal(defaultGeometry('dc').slots, 24)
})
