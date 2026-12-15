import test from 'node:test'
import assert from 'node:assert/strict'
import { defaultGeometry } from '../src/field/geometry'
import { assemblyParts, defaultWindings } from '../src/assembly'
import { buildAssembly } from '../src/assembly/model'
import { defaultView, projection } from '../src/assembly/projection'
import type { Vec3 } from '../src/domain/types'

for (const kind of ['sm', 'round', 'dc', 'im', 'transformer'] as const) {
  test(
    kind + ' in glTF metres and engineering mm agrees at every part in ten disassembly cycles',
    () => {
      const params = defaultGeometry(kind)
      const parts = assemblyParts(kind, params)
      const machine = { id: 'source', kind, revision: 'r', parts, frame: 'Z_UP_MM' as const }
      const metres = ([x, y, z]: Vec3): Vec3 => [x * 0.001, z * 0.001, -y * 0.001]
      const imported = {
        ...machine,
        frame: 'Y_UP_M' as const,
        parts: parts
          .map((p) => ({
            ...p,
            explode: metres(p.explode),
            anchor: metres(p.anchor),
            name: 'same label',
            nodes: [...p.nodes].reverse(),
          }))
          .reverse(),
      }
      const source = buildAssembly(machine, params),
        copy = buildAssembly(imported, params)
      const view = defaultView(kind),
        screen = projection(copy, imported)
      const id = kind === 'transformer' ? 'winding.hv' : 'rotor.core'
      const reference = copy.node(id).matrixWorld.clone()
      for (let i = 0; i < 10; i++) {
        const fraction = (i + 1) / 10
        source.pose(fraction)
        Object.assign(view, { explode: fraction, isolated: [id], cut: 'x', offset: i })
        screen.update(view, 580, 420, [id])
        assert.ok(copy.meshes.every((mesh) => mesh.visible === (mesh.userData.partId === id)))
        for (const p of parts) {
          const a = source.node(p.id).matrixWorld.elements,
            b = copy.node(p.id).matrixWorld.elements
          assert.ok(a.every((v, i) => Math.abs(v - b[i]) < 1e-9))
        }
        Object.assign(view, { isolated: [], hidden: [id] })
        screen.update(view, 580, 420, [])
        assert.ok(copy.meshes.filter((m) => m.userData.partId === id).every((m) => !m.visible))
        Object.assign(view, defaultView(kind), { explode: 0 })
        screen.update(view, 580, 420, [])
        assert.deepEqual(copy.node(id).matrixWorld, reference)
        assert.ok(copy.meshes.every((m) => m.visible))
      }
      copy.dispose()
      source.dispose()
    },
  )
}
test('DC winding trace binds one verified coil to two adjacent bars and no other part', () => {
  const params = defaultGeometry('dc'),
    parts = assemblyParts('dc', params)
  const winding = defaultWindings('dc', params)
  const machine = {
    id: 'dc',
    kind: 'dc' as const,
    revision: 'r',
    parts,
    windings: winding,
    frame: 'Z_UP_MM' as const,
  }
  const view = defaultView('dc'),
    model = buildAssembly(machine, params)
  view.trace = 'C1'
  projection(model, machine).update(view, 400, 300, ['rotor.armature'])
  assert.deepEqual(
    [...new Set(model.meshes.filter((m) => m.visible).map((m) => m.userData.partId))].sort(),
    ['rotor.armature', 'rotor.commutator'],
  )
  assert.equal(
    model.meshes.filter((m) => m.visible && m.userData.partId === 'rotor.commutator').length,
    2,
  )
  model.dispose()
  winding[0].verified = false
  const unverified = buildAssembly(machine, params)
  assert.equal(unverified.traces.size, 0)
  unverified.dispose()
})
