import { test } from 'node:test'
import assert from 'node:assert/strict'
import { builtins, initialInput, inspect, acceptPack, packMachine, preflight } from '../src/domain/catalog'
import { machineKey } from '../src/domain/identity'
import { resolveSelection } from '../src/domain/links'

test('each topology enters independently with fully linked parts, sources, ports and course', () => {
  const library = builtins()
  assert.equal(new Set(library.map((m) => m.family)).size, 4)
  assert.equal(new Set(library.map((m) => m.kind)).size, 5)
  for (const m of library) {
    const check = inspect(m)
    assert.deepEqual(check.errors, [], m.id + JSON.stringify(check.errors))
    assert.deepEqual(check.restricted, {}, m.id)
    assert.equal(check.redistributable, true)
    assert.ok(initialInput(m).wires.length)
    assert.ok(m.parts.length > 8 && m.windings.length > 1 && m.experiments.length)
    assert.equal('speed' in m.ratings, m.family !== 'tx')
    assert.equal('sequence' in m.defaults, m.family === 'sm' || m.family === 'im')
    assert.ok(m.elements.every((id) => resolveSelection(m, m.defaults, { kind: 'element', id }).notes.length))
  }
})
test('preview is nonmutating, supports another same-name preset and refuses replacement', () => {
  const library = builtins()
  for (const m of [library.find((m) => m.family === 'im')!, library.find((m) => m.family === 'tx')!]) {
    const device = { ...m, id: 'sample.' + m.id, distribution: 'local' as const }
    const raw = packMachine(device)
    const check = preflight(raw, library)
    assert.equal(check.errors.length, 0)
    assert.equal(check.redistributable, false)
    assert.equal(library.length, 5)
    const next = acceptPack(check, library)
    assert.equal(next.length, 6)
    assert.equal(acceptPack(preflight(raw, next), next).length, 6)
    const other = packMachine({ ...device, name: '替代' })
    assert.throws(() => acceptPack(preflight(other, next), next), /冲突/)
    assert.ok(preflight(raw.replace(m.name, '篡改'), library).errors.length)
    assert.equal(library.length, 5)
  }
})
test('unexpected content, invalid references, duplicate terminals and cycles are localised', () => {
  const m = builtins().find((m) => m.family === 'im')!
  const cycle = structuredClone(m)
  cycle.parts[0].parentId = cycle.parts[1].id
  cycle.parts[1].parentId = cycle.parts[0].id
  assert.ok(inspect(cycle).errors.some((e) => e.field.includes(cycle.parts[0].id)))
  const bad = structuredClone(m)
  bad.windings[0].terminals.push(bad.windings[1].terminals[0])
  bad.parts[0].nodes = ['typo']
  bad.bindings[0].regions.push('removed')
  assert.ok(inspect(bad).errors.length >= 3)
  const pack = JSON.parse(packMachine({ ...m, id: 'sample' }))
  for (const value of [
    { ...pack, script: 'x' },
    { ...pack, version: 9 },
    { ...pack, key: machineKey(m) },
    { ...pack, machine: { ...pack.machine, file: '../other' } },
  ]) {
    assert.ok(preflight(JSON.stringify(value), []).errors.length)
  }
})
test('a proportional model retains navigation and refuses absolute field readings', () => {
  const m = builtins().find((m) => m.family === 'tx')!
  const check = inspect({ ...m, dimensional: false, distribution: 'unknown', evidence: [] })
  assert.equal(check.errors.length, 0)
  assert.equal(check.redistributable, false)
  assert.ok(check.restricted.field)
  assert.equal(check.restricted.assembly, undefined)
  const missing = structuredClone(m)
  delete missing.defaults.muIron
  assert.ok(inspect(missing).restricted.field?.includes('muIron'))
})
