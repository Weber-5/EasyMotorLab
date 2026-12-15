import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { instantiateSteady } from '../src/runtime/steady'
import { electricalDefaults } from '../src/electrical'

test('Rust WebAssembly adapter computes new points after a rejected request', async () => {
  const bytes = await readFile(new URL('../src/generated/em_web.wasm', import.meta.url))
  const solve = await instantiateSteady(Uint8Array.from(bytes).buffer)
  const params = { ...electricalDefaults('sm'), poles: 4, field: 0.8 }
  assert.throws(
    () => solve('sm', 'sm', { params: { ...params, field: 0 }, wires: [], windings: [] }),
    (e: any) => e.field === 'field' && !!e.message,
  )
  const result = solve('sm', 'sm', { params, wires: [], windings: [] })
  assert.ok(Math.abs(result.values.current - 3.78781753612) < 1e-8)
  assert.equal(result.values.speed, 1500)
})
