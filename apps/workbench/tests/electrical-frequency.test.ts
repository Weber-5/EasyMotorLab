import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { builtins, initialInput } from '../src/domain/catalog'
import { operatingReactance } from '../src/electrical/frequency'
import { instantiateSteady } from '../src/runtime/steady'

test('circuit reactances reproduce the operating voltage drops at a changed frequency', async () => {
  const wasm = await readFile(new URL('../src/generated/em_web.wasm', import.meta.url))
  const solve = await instantiateSteady(Uint8Array.from(wasm).buffer)
  const branches = {
    sm: [
      ['xd', 'XdId', 'Id'],
      ['xq', 'XqIq', 'Iq'],
    ],
    round: [['xs', 'XsI', 'I']],
    im: [
      ['x1', 'X1I', 'I'],
      ['x2', 'X2I2', 'I2'],
    ],
  }
  for (const kind of ['sm', 'round', 'im'] as const) {
    const m = builtins().find((item) => item.kind === kind)!
    const input = initialInput(m)
    for (const frequency of [25, 50, 60]) {
      input.params.frequency = frequency
      const { vectors } = solve(m.family, kind, input)
      for (const [key, drop, current] of branches[kind]) {
        const x = operatingReactance(input.params, key)!
        assert.ok(Math.abs(x - Math.hypot(...vectors[drop]) / Math.hypot(...vectors[current])) < 1e-9)
      }
      if (kind === 'im') assert.equal(operatingReactance(input.params, 'xm'), 82 * (frequency / 50))
    }
    assert.equal(operatingReactance(input.params, 'ra'), undefined)
    assert.equal(operatingReactance({ ...input.params, baseFrequency: 0 }, branches[kind][0][0]), undefined)
  }
})
