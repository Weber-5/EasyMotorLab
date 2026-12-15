/** Developer check only. Measures the synchronous JS↔Rust call, not worker or view latency. */
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { builtins, initialInput } from '../src/domain/catalog'
import { instantiateSteady } from '../src/runtime/steady'

const bytes = Uint8Array.from(await readFile(new URL('../src/generated/em_web.wasm', import.meta.url))).buffer
const runs = 1000
const summary = (xs: number[]) => {
  const sorted = xs.toSorted((a, b) => a - b)
  const quantile = (q: number) => Number(sorted[Math.ceil(q * xs.length) - 1].toFixed(4))
  return { samples: xs.length, p50_ms: quantile(0.5), p95_ms: quantile(0.95) }
}
for (const machine of builtins()) {
  const { kind, family } = machine
  const input = initialInput(machine)
  const modelKey = family === 'sm' ? 'field' : family === 'tx' ? 'voltage' : 'load'
  const nominal = Number(input.params[modelKey])
  const fresh: number[] = [],
    warm: number[] = []
  for (let i = 0; i < 30; i++) {
    const start = performance.now()
    const solve = await instantiateSteady(bytes)
    const result = solve(family, kind, input)
    fresh.push(performance.now() - start)
    assert.ok(Math.abs(result.values.balanceError) <= 1e-6)
  }
  const solver = await instantiateSteady(bytes)
  let maxPowerError = 0
  for (let i = 0; i < runs + 50; i++) {
    input.params[modelKey] = nominal * (0.75 + (0.5 * i) / (runs + 50))
    const start = performance.now()
    const result = solver(family, kind, input)
    const dt = performance.now() - start
    if (i >= 50) warm.push(dt)
    maxPowerError = Math.max(maxPowerError, Math.abs(result.values.balanceError))
  }
  assert.ok(maxPowerError <= 1e-6)
  console.log(JSON.stringify({ kind, freshInstance: summary(fresh), warm: summary(warm), maxPowerError }))
}
