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

test('editing a live machine recomputes its generated anchors and movement without changing the package', () => {
  for (const kind of ['im', 'transformer'] as const) {
    const defaults = defaultGeometry(kind)
    const original = { ...definition(kind, defaults), defaults }
    original.parts.reverse()
    original.parts[0].name = '教师另取的名称'
    const digestBefore = JSON.stringify(original)
    const change = scaled(kind, 1.5)
    const altered = buildAssembly(original, change)
    const reference = model(kind, change)
    try {
      altered.pose(1)
      reference.pose(1)
      for (const part of assemblyParts(kind, change)) {
        assert.ok(
          altered.node(part.id).position.distanceTo(reference.node(part.id).position) < 1e-9,
          part.id + ' displacement',
        )
        assert.deepEqual(altered.parts.find((q) => q.id === part.id)?.anchor, part.anchor)
      }
      assert.equal(altered.parts[0].name, '教师另取的名称')
      assert.equal(JSON.stringify(original), digestBefore)
    } finally {
      altered.dispose()
      reference.dispose()
    }
  }
})

test('custom coordinate overrides survive a geometry change in a metre-based package', () => {
  const defaults = defaultGeometry('sm')
  const original = { ...definition('sm', defaults), defaults, frame: 'Y_UP_M' as const }
  for (const p of original.parts) {
    for (const k of ['anchor', 'explode'] as const) {
      const [x, y, z] = p[k]
      p[k] = [x / 1000, z / 1000, -y / 1000]
    }
  }
  const target = original.parts.find((p) => p.id === 'rotor.shaft')!
  target.explode = [0.01, 0.02, 0.03]
  const altered = buildAssembly(original, { ...defaults, stack: 140 })
  try {
    altered.pose(1)
    assert.deepEqual(altered.node(target.id).position.toArray(), [10, -30, 20])
    assert.equal(altered.parts.find((p) => p.id === target.id)?.anchor[1], 0.173)
  } finally {
    altered.dispose()
  }
})
