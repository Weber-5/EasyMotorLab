import test from 'node:test'
import assert from 'node:assert/strict'
import { Box3, Vector3 } from 'three'
import { defaultGeometry } from '../src/field/geometry'
import { assemblyParts } from '../src/assembly'
import { buildAssembly, drawingVector } from '../src/assembly/model'

for (const kind of ['sm', 'round', 'dc', 'im', 'transformer'] as const) {
  test(kind + ' builds identity-tagged meshes, follows parents and resets all poses', () => {
    const g = defaultGeometry(kind)
    const parts = assemblyParts(kind, g).reverse()
    const machine = { id: 'unit.' + kind, revision: 'v1', frame: 'Z_UP_MM' as const, kind, parts }
    const model = buildAssembly(machine, g)
    const nodes = new Set<string>()
    for (const mesh of model.meshes) {
      assert.equal(mesh.userData.machineId, machine.id)
      assert.equal(mesh.userData.revision, machine.revision)
      const p = parts.find((p) => p.id === mesh.userData.partId)!
      assert.ok(p.nodes.includes(mesh.userData.nodeId))
      nodes.add(mesh.userData.nodeId)
      const pos = mesh.geometry.attributes.position
      assert.ok(pos.count && pos.array.every(Number.isFinite))
      assert.ok(mesh.geometry.attributes.normal.array.every(Number.isFinite))
    }
    assert.deepEqual(nodes, new Set(parts.flatMap((p) => p.nodes)))
    const boxes = () => parts.map((p) => new Box3().setFromObject(model.node(p.id)))
    const origin = boxes()
    for (let i = 0; i < 10; i++) {
      model.pose(0.419)
      model.pose(1)
      const child = parts.find((p) => p.parentId)!
      const parent = parts.find((p) => p.id === child.parentId)!
      const position = model.node(child.id).getWorldPosition(new Vector3())
      const ancestor = model.node(parent.id).getWorldPosition(new Vector3())
      assert.deepEqual(position.sub(ancestor).toArray(), child.explode)
      model.pose(0.18)
      model.pose(0)
      assert.deepEqual(boxes(), origin)
    }
    model.dispose()
    assert.throws(() => buildAssembly({ ...machine, parts: parts.slice(1) }, g), /部件/)
    assert.throws(
      () =>
        buildAssembly(
          { ...machine, parts: parts.map((p, i) => (i ? p : { ...p, nodes: ['missing'] })) },
          g,
        ),
      /节点/,
    )
  })
}
test('glTF metre and drawing mm motion agree including handedness', () => {
  assert.deepEqual(drawingVector([0.011, 0.033, -0.022], 'Y_UP_M'), [11, 22, 33])
  assert.deepEqual(drawingVector([11, 22, 33], 'Z_UP_MM'), [11, 22, 33])
})
test('mechanical angle turns every rotor exactly once and leaves brushes stationary', () => {
  const g = defaultGeometry('sm'),
    parts = assemblyParts('sm', g)
  const model = buildAssembly({ kind: 'sm', id: 'base', revision: '1', frame: 'Z_UP_MM', parts }, g)
  model.orient(90)
  model.pose(0)
  for (const p of parts) {
    const point = model.node(p.id).localToWorld(new Vector3(100, 0, 0))
    const expected = p.rotating ? new Vector3(0, 100, 0) : new Vector3(100, 0, 0)
    assert.ok(point.distanceTo(expected) < 1e-9, p.id)
  }
  model.dispose()
})
test('four-pole distributed field has two slotted belts per pole pair', () => {
  const g = { ...defaultGeometry('round'), poles: 4, rotorSlots: 16, rotorSlotHalf: 3 }
  const parts = assemblyParts('round', g)
  const model = buildAssembly({ kind: 'round', id: 'new', revision: '1', frame: 'Z_UP_MM', parts }, g)
  const wedge = model.meshes.find((m) => m.userData.partId === 'rotor.wedges')!
  const pos = wedge.geometry.attributes.position
  const angles = Array.from(
    { length: pos.count },
    (_, i) => ((Math.atan2(pos.getY(i), pos.getX(i)) * 180) / Math.PI + 360) % 360,
  )
  for (const corner of [28.125, 118.125, 208.125, 298.125])
    assert.ok(angles.some((a) => Math.abs(a - corner + g.rotorSlotHalf) < 1e-4))
  model.dispose()
})
