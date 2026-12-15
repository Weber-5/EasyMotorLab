import test from 'node:test'
import assert from 'node:assert/strict'
import { benchNetwork, inspectWiring, canonicalNodes, type Wire } from '../src/lab/wiring.ts'

const dc = benchNetwork('dc', { excitation: 'separate' })
const sm = benchNetwork('sm', { connection: 'Y', sequence: 'ABC' })
const tx = benchNetwork('tx', { supply: 'lv', secondary: 'open' })

test('isolated excitation, shaft sensors and proper parallel voltmeters', () => {
  for (const net of [dc, sm, tx]) assert.deepEqual(inspectWiring(net, net.wires), [])
  const nodes = canonicalNodes(dc.wires)
  assert(nodes.some((n) => n.includes('A1') && n.includes('V+')))
  assert(!nodes.some((n) => n.includes('A1') && n.includes('F1')))
  assert(dc.branches.some((b) => b.kind === 'coupling'))
  assert(dc.wires.some((w) => w.includes('shaft') && w.includes('T.in')))
  assert(inspectWiring(dc, [...dc.wires, ['A1', 'F1']]).some((e) => e.code === 'short'))
  assert(inspectWiring(dc, [...dc.wires, ['shaft', 'A1']]).some((e) => e.code === 'domain'))
  assert(
    inspectWiring(
      sm,
      sm.wires.filter((w) => !w.includes('V1')),
    ).some((e) => e.ports.includes('V1')),
  )
})

test('equivalent branch routing is accepted, actual phase or connection changes are detected', () => {
  const rerouted: Wire[] = sm.wires.filter((w) => !w.includes('V+'))
  const a = sm.wires.find((w) => w.includes('V+'))!
  const other = canonicalNodes(sm.wires)
    .find((n) => n.includes('V+'))!
    .find((id) => !a.includes(id))!
  rerouted.push(['V+', other])
  assert.deepEqual(canonicalNodes(sm.wires), canonicalNodes(rerouted.reverse()))
  assert.deepEqual(inspectWiring(sm, rerouted), [])
  const delta = benchNetwork('sm', { connection: 'D', sequence: 'ABC' })
  const reversed = benchNetwork('sm', { connection: 'Y', sequence: 'ACB' })
  assert.notDeepEqual(canonicalNodes(sm.wires), canonicalNodes(delta.wires))
  assert.notDeepEqual(canonicalNodes(sm.wires), canonicalNodes(reversed.wires))
  assert(inspectWiring(sm, reversed.wires).length)
  const shunt = benchNetwork('dc', { excitation: 'shunt' })
  assert.deepEqual(inspectWiring(shunt, shunt.wires), [])
  assert(inspectWiring(dc, shunt.wires).length)
})

test('open side and true terminal identities follow transformer supply side', () => {
  const hv = benchNetwork('tx', { supply: 'hv', secondary: 'open' })
  assert(!tx.ports.some((p) => p.id === 'shaft'))
  assert.deepEqual(tx.ports.map((p) => p.id).sort(), hv.ports.map((p) => p.id).sort())
  assert(!tx.wires.flat().includes('H1'))
  assert(!hv.wires.flat().includes('X1'))
  assert(inspectWiring(tx, [...tx.wires, ['H1', 'H2']]).some((e) => e.code === 'open'))
  assert(inspectWiring(tx, hv.wires).length)
  const loaded = benchNetwork('tx', { supply: 'lv', secondary: 'loaded' })
  assert.deepEqual(inspectWiring(loaded, loaded.wires), [])
  assert(inspectWiring(tx, loaded.wires).length)
})

test('polarities, invalid ports, self loops and isolated loops are diagnosed', () => {
  const reversed = dc.wires.map((w) => w.map((id) => (id === 'V+' ? 'V-' : id === 'V-' ? 'V+' : id)) as Wire)
  assert(inspectWiring(dc, reversed).some((e) => e.code === 'polarity'))
  assert(inspectWiring(sm, [...sm.wires, ['U1', 'Rcvt']]).some((e) => e.code === 'unknown'))
  assert(inspectWiring(dc, [['A1', 'A1']]).some((e) => e.code === 'loop'))
  assert(
    inspectWiring(dc, [
      ['A1', 'V+'],
      ['V-', 'A2'],
    ]).some((e) => e.code === 'isolated'),
  )
})
