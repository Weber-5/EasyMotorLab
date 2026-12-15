import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { makeEngine } from '../src/field/engine'
const binary = () =>
  readFileSync(new URL('../../../target/wasm32-unknown-unknown/release/em_field.wasm', import.meta.url))

test('WASM radial and Cartesian meshes, operator reuse and failure recovery', async () => {
  const solve = await makeEngine(binary())
  const x = [0, 45, 90, 135, 180, 225, 270, 315, 360]
  const grid = {
    polar: true,
    x,
    y: [0, 5, 10],
    mu: [100, 1],
    tags: Array.from({ length: 16 }, (_, i) => i % 2),
    angleDeg: 0,
    stackMm: 1,
    sideOnly: false,
  }
  const first = solve(grid, [100, -100], () => {})
  assert.equal(first.reused, false)
  assert.equal(first.tri.length / 3, 24)
  assert.equal(first.xy.length / 2, 17)
  assert.ok(first.residual < 1e-8)
  const other = solve(grid, [200, -200], () => {})
  assert.ok(other.reused)
  assert.deepEqual(
    first.az.map((a) => a * 2),
    other.az,
  )
  const cold = await makeEngine(binary())
  assert.deepEqual(cold(grid, [200, -200], () => {}).b, other.b)
  assert.equal(solve({ ...grid, angleDeg: 3 }, [200, -200], () => {}).reused, false)
  assert.throws(() => solve({ ...grid, x: [...x.slice(0, -1), 350] }, [0, 0], () => {}))
  const zero = solve(grid, [0, 0], () => {})
  assert.ok(zero.b.every((b) => b === 0))
  const cart = solve(
    {
      polar: false,
      x: [-1, 0, 1],
      y: [-1, 0, 1],
      mu: [1],
      tags: [0, 0, 0, 0],
      angleDeg: 0,
      stackMm: 1,
      sideOnly: false,
    },
    [1],
    () => {},
  )
  assert.equal(cart.tri.length / 3, 8)
})
