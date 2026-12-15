import test from 'node:test'
import assert from 'node:assert/strict'
import { defaultGeometry, phaseBelt } from '../src/field/geometry'
import { assemblyParts, defaultWindings } from '../src/assembly'

for (const kind of ['sm', 'round', 'dc', 'im', 'transformer'] as const) {
  test(kind + ' has a connected forest of real parts and distinct stable scene nodes', () => {
    const g = defaultGeometry(kind)
    const parts = assemblyParts(kind, g)
    const byId = new Map(parts.map((p) => [p.id, p]))
    const nodes = parts.flatMap((p) => p.nodes)
    assert.equal(byId.size, parts.length)
    assert.equal(new Set(nodes).size, nodes.length)
    for (const p of parts) {
      assert.ok(p.nodes.length && p.role && [...p.anchor, ...p.explode].every(Number.isFinite))
      const seen = new Set([p.id])
      for (let next = p.parentId; next; next = byId.get(next)!.parentId) {
        assert.ok(byId.has(next) && !seen.has(next))
        seen.add(next)
      }
    }
    const windings = defaultWindings(kind, g)
    for (const w of windings) assert.ok(byId.get(w.partId)?.regions.includes(w.regionId))
    if (kind === 'transformer') {
      assert.ok(parts.every((p) => !p.rotating))
      assert.ok(windings.every((w) => w.limb && w.side && !w.sides && w.terminals.length === 2))
      return
    }
    assert.ok(byId.get('rotor.shaft')?.rotating)
    if (kind === 'im') {
      assert.ok(!byId.has('supply.brushes') && !byId.has('rotor.rings'))
      assert.equal(windings.find((w) => w.id === 'rotor.cage')!.terminals.length, 0)
    } else {
      assert.equal(byId.get('supply.brushes')?.rotating, false)
      assert.equal(byId.get(kind === 'dc' ? 'rotor.commutator' : 'rotor.rings')?.rotating, true)
    }
    const slots = new Set<string>()
    for (const winding of windings.filter((w) => w.id.includes('armature'))) {
      for (const side of winding.sides!) {
        const key = side.slot + '-' + side.layer
        assert.ok(!slots.has(key))
        slots.add(key)
        if (kind !== 'dc')
          assert.deepEqual(phaseBelt(side.slot, g.slots, g.poles), {
            phase: winding.phase,
            sign: side.sign,
          })
        const pair = winding.sides!.filter((s) => s.coil === side.coil)
        assert.equal(pair.length, 2)
        assert.equal(pair[0].sign, -pair[1].sign)
        assert.equal((pair[1].slot - pair[0].slot + g.slots) % g.slots, g.slots / g.poles)
      }
    }
    assert.equal(slots.size, g.slots * (kind === 'dc' ? 2 : 1))
  })
}
test('changed pole and slot counts are recomputed and impossible phase belts rejected', () => {
  const g = { ...defaultGeometry('im'), poles: 2, slots: 24 }
  assert.equal(defaultWindings('im', g).find((w) => w.phase === 'B')!.sides!.length, 8)
  assert.throws(() => defaultWindings('im', { ...g, slots: 23 }))
})
