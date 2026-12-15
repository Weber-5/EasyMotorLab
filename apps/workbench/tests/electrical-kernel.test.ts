import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { instantiateSteady } from '../src/runtime/steady'
import { defaultGeometry } from '../src/field/geometry'
import { defaultWindings } from '../src/assembly'
import { electricalDefaults, quantities, validateElectrical } from '../src/electrical'
import { buildDiagram, rotate, type Complex } from '../src/electrical/vectors'
import type { Input, Params, SectionKind } from '../src/domain/types'

const bytes = await readFile(new URL('../src/generated/em_web.wasm', import.meta.url))
const run = await instantiateSteady(Uint8Array.from(bytes).buffer)
function calculate(kind: SectionKind, patch: Params = {}) {
  const params = { ...defaultGeometry(kind), ...electricalDefaults(kind), ...patch }
  const input: Input = { params, windings: defaultWindings(kind, params), wires: [] }
  assert.deepEqual(validateElectrical(kind, input), [])
  const family = kind === 'round' ? 'sm' : kind === 'transformer' ? 'tx' : kind
  const result = run(family, kind, input)
  const meta = quantities(kind)
  for (const [key, x] of Object.entries(result.values)) {
    assert.ok(meta[key]?.unit && Number.isFinite(x), kind + '/' + key)
  }
  const x = result.values
  assert.ok(x.kvlError < 1e-8 && x.kclError < 1e-8 && Math.abs(x.balanceError) <= 1e-6)
  if (kind === 'dc') assert.deepEqual(result.vectors, {})
  else {
    const vectors = result.vectors
    const d = buildDiagram(kind, vectors, 'running', 'phase', input.params.supply === 'hv')
    for (const ref of Object.values(vectors).filter(([r, i]) => r || i)) {
      const graph = rotate(d, ref)
      function end(id: string): Complex {
        return graph.find((v) => v.id === id)!.to
      }
      function same(a: Complex, b: Complex) {
        assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-8)
      }
      same(end('U'), end(kind === 'sm' ? 'XqIq' : kind === 'round' ? 'XsI' : 'X1I'))
      if (kind !== 'round') same(end('I'), end(kind === 'sm' ? 'guide-Iq' : 'I0'))
    }
  }
  return x
}
test('Rust/Wasm + TS: new arbitrary operating points for all 5 teaching devices', () => {
  for (let i = 0; i < 24; i++) {
    const load = 0.15 + i * 0.479
    const a = calculate('dc', {
      load,
      voltage: 185 + i,
      excitation: i % 2 ? 'shunt' : 'separate',
      rf: 190 + i,
    })
    const b = calculate('im', { load, voltage: 340 + i, frequency: 48 + i / 5, r2: 1.7 + i / 40 })
    const c = calculate('sm', {
      load,
      field: 0.85 + i / 29,
      connection: i % 2 ? 'D' : 'Y',
      sequence: i % 2 ? 'ACB' : 'ABC',
    })
    const d = calculate('round', { load, field: 0.99 + i / 64, frequency: 41 + i / 2 })
    for (const x of [a, b, c, d]) {
      assert.ok(Math.abs(x.shaftPower - (load * x.speed * Math.PI) / 30) < 1e-6)
      assert.ok(x.efficiency >= 0 && x.efficiency <= 1)
    }
    const e = calculate('transformer', {
      supply: i % 2 ? 'hv' : 'lv',
      voltage: 80 + i * 2,
      secondary: i % 3 ? 'loaded' : 'open',
      loadX: i - 10.77,
    })
    assert.ok(e.referralError < 1e-8)
  }
})
test('Rust/Wasm: invalid requests and no-load limits do not leak the last successful values', () => {
  const a = calculate('sm', { field: 1.25 })
  assert.ok(a.reactive > 0 && a.pf < 1)
  assert.throws(
    () => calculate('sm', { load: 9999 }),
    (error: any) => error.code === 'NO_STEADY_POINT' && !error.values,
  )
  assert.ok(calculate('sm', { field: 1.3 }).reactive < 0)
  const b = calculate('im', { given: 'speed', speed: 1500 })
  assert.ok(!('rotorResistance' in b))
  assert.ok(!('efficiency' in b))
  const c = calculate('im', { given: 'locked' })
  assert.equal(c.shaftPower, 0)
  assert.ok(c.torque > 0)
  const tx = calculate('transformer', { voltage: 100, rHv: 0, xHv: 0, rfe: 100 / 0.3, xm: 250 })
  assert.ok(Math.abs(tx.current - 0.5) < 1e-10 && Math.abs(tx.power - 30) < 1e-10)
})
