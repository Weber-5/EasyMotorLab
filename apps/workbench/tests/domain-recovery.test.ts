import test from 'node:test'
import { strict as assert } from 'node:assert'
import { builtins, inspect, packMachine, preflight } from '../src/domain/catalog'
import { change, commit, createCase, dirty, diagnostics } from '../src/domain/case'
import { prepare } from '../src/runtime/jobs'
import { zonesFor } from '../src/field/selection'
import { resolveSelection } from '../src/domain/links'
import { makeSection } from '../src/field/section'

test('equivalent mA and kV edits retain the actual experiment identity', () => {
  const m = builtins().find((m) => m.kind === 'sm')!
  for (const field of [0.7, 1.15, 1.4, 1.269]) {
    const c = createCase(m)
    change(m, c, 'field', field)
    commit(m, c)
    const before = prepare(m, c, 'steady')
    change(m, c, 'field', Math.round(field * 1000), 'mA')
    change(m, c, 'voltage', 0.38, 'kV')
    assert.equal(dirty(c), false)
    assert.equal(prepare(m, c, 'steady').digest, before.digest)
    change(m, c, 'field', field + 1e-12, 'A')
    assert.equal(dirty(c), true)
  }
})
test('fixing an unrelated invalid dimension does not leave the slot layout stale', () => {
  const m = builtins().find((m) => m.kind === 'sm')!,
    c = createCase(m)
  change(m, c, 'shaftR', '')
  change(m, c, 'slots', 48)
  change(m, c, 'shaftR', 12)
  assert.deepEqual(diagnostics(m, c), [])
  assert.equal(c.draft.windings.find((w) => w.phase === 'B')!.sides!.length, 16)
})
test('relative scale and missing material never certify an incomplete return winding', () => {
  for (const m of builtins().filter((m) => m.family === 'sm' || m.family === 'im')) {
    m.windings[0].sides = []
    m.dimensional = false
    delete m.defaults.muIron
    const report = preflight(packMachine(m), [])
    assert.ok(report.errors.some((e) => e.field === m.windings[0].id))
    assert.ok(inspect(m).restricted.lab)
  }
})
test('choosing a B or C phase part or terminal locates only its actual conductors', () => {
  for (const m of builtins().filter((m) => m.family === 'sm' || m.family === 'im')) {
    const input = createCase(m).draft
    const zones = makeSection(m.kind, input).zones
    for (const w of input.windings.filter((w) => w.phase))
      for (const s of [
        { kind: 'part', id: w.partId },
        { kind: 'port', id: w.terminals[0] },
        { kind: 'winding', id: w.id },
      ] as const) {
        const indices = zonesFor(m, input, zones, s, resolveSelection(m, input.params, s))
        assert.ok(indices.length === w.sides?.length && indices.every((i) => zones[i].winding === w.id))
      }
  }
})
