import test from 'node:test'
import assert from 'node:assert/strict'
import { Vector3 } from 'three'
import { Fabricator } from '../src/assembly/fabricator'

test('annular sectors preserve the axial datum, orientation and material batching', () => {
  const shop = new Fabricator()
  shop.band('pole', 'steel', 10, 20, -60, 60, -30, 30)
  shop.band('pole', 'steel', 10, 20, -60, 60, 150, 210)
  shop.block('pole', 'copper', [3, 0, 0], [1, 1, 1])
  const meshes = shop.finish().get('pole')!
  assert.equal(meshes.length, 2)
  const { geometry } = meshes.find((m) => m.material.name === 'steel')!
  geometry.computeBoundingBox()
  const { min, max } = geometry.boundingBox!
  assert.deepEqual([min.z, max.z], [-60, 60])
  assert.ok(Math.abs(max.y - 10) < 1e-5 && Math.abs(min.y + 10) < 1e-5)
  const p = geometry.attributes.position
  const n = geometry.attributes.normal
  for (let i = 0; i < p.count; i++) {
    const normal = new Vector3().fromBufferAttribute(n, i)
    assert.ok(Math.abs(normal.length() - 1) < 0.00001)
    const position = new Vector3().fromBufferAttribute(p, i)
    if (Math.abs(normal.z) > 0.9) assert.ok(normal.dot(position) > 0)
  }
  assert.throws(() => shop.band('pole', 'steel', 20, 10, -60, 60), /pole/)
})
