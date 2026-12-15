import assert from 'node:assert/strict'
import test from 'node:test'
import { assemblyParts, defaultWindings } from '../src/assembly'
import { buildAssembly } from '../src/assembly/model'
import { defaultGeometry, type Geometry } from '../src/field/geometry'
import { fieldFields } from '../src/field'
import type { SectionKind } from '../src/domain/types'

function scaled(kind: SectionKind, ratio: number) {
  const g = defaultGeometry(kind)
  for (const f of fieldFields(kind)) if (f.unit === 'mm') g[f.key] *= ratio
  return g
}
function definition(kind: SectionKind, g: Geometry) {
  return {
    kind,
    id: 'fixture',
    revision: '1',
    frame: 'Z_UP_MM' as const,
    parts: assemblyParts(kind, g),
    windings: defaultWindings(kind, g),
  }
}
function model(kind: SectionKind, g: Geometry) {
  return buildAssembly(definition(kind, g), g)
}

for (const kind of ['sm', 'dc', 'im', 'round', 'transformer'] as const) {
  test(kind + ' scales auxiliary hardware, anchors and disassembly with the physical envelope', () => {
    const native = defaultGeometry(kind)
    const original = model(kind, native)
    try {
      for (const scale of [kind === 'transformer' ? 0.2 : 0.33, 1.8]) {
        const g = scaled(kind, scale)
        const mini = model(kind, g)
        try {
          assert.equal(mini.meshes.length, original.meshes.length)
          for (const [i, m] of mini.meshes.entries()) {
            const ref = original.meshes[i]
            assert.equal(m.userData.partId, ref.userData.partId)
            assert.equal(m.material.name, ref.material.name)
            m.geometry.computeBoundingBox()
            ref.geometry.computeBoundingBox()
            for (const side of ['min', 'max'] as const) {
              const extent = ref.geometry.boundingBox![side].clone().multiplyScalar(scale)
              assert.ok(
                m.geometry.boundingBox![side].distanceTo(extent) < 1e-4,
                m.userData.partId + ' ' + side,
              )
            }
          }
          const parts = assemblyParts(kind, native)
          assemblyParts(kind, g).forEach((p, i) => {
            for (const key of ['anchor', 'explode'] as const)
              p[key].forEach((v, j) => assert.ok(Math.abs(v - scale * parts[i][key][j]) < 1e-8, p.id))
          })
        } finally {
          mini.dispose()
        }
      }
    } finally {
      original.dispose()
    }
  })
}
test('transformer main insulation never enters the yoke at a narrow clearance', () => {
  const g = { ...defaultGeometry('transformer'), coilHeight: 95 }
  const tx = model('transformer', g)
  const mesh = tx.meshes.find((m) => m.userData.partId === 'insulation.main')!
  mesh.geometry.computeBoundingBox()
  const box = mesh.geometry.boundingBox!
  assert.ok(box.max.y < g.windowHeight / 2 && box.min.y > -g.windowHeight / 2)
  assert.ok(box.max.y >= g.coilHeight / 2 && box.min.y <= -g.coilHeight / 2)
  tx.dispose()
})
test('missing or unmatched coil returns leave only isolated active sides', () => {
  for (const kind of ['im', 'sm', 'dc', 'round'] as const) {
    const g = defaultGeometry(kind)
    const input = definition(kind, g)
    const armature = input.windings[0]
    for (const invalid of [[], armature.sides!.slice(1)]) {
      armature.sides = invalid
      const m = buildAssembly(input, g)
      const body = m.meshes.filter((mesh) => mesh.userData.partId === armature.partId)
      assert.ok(body.length > 0)
      for (const mesh of body) {
        mesh.geometry.computeBoundingBox()
        const bounds = mesh.geometry.boundingBox!
        assert.ok(bounds.max.z <= g.stack / 2 && bounds.min.z >= -g.stack / 2, armature.id)
      }
      assert.equal(m.traces.size, 0)
      m.dispose()
    }
  }
})
test('an omitted winding manifest cannot authorize a commutator trace', () => {
  const g = defaultGeometry('dc')
  const m = buildAssembly({ ...definition('dc', g), windings: undefined }, g)
  try {
    assert.equal(m.traces.size, 0)
  } finally {
    m.dispose()
  }
})
