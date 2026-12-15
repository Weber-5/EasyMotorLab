import test from 'node:test'
import assert from 'node:assert/strict'
import { Vector2 } from 'three'
import { assemblyParts } from '../src/assembly'
import { buildAssembly } from '../src/assembly/model'
import { projection, defaultView } from '../src/assembly/projection'
import { raster } from '../src/assembly/raster'
import { defaultGeometry } from '../src/field/geometry'

for (const kind of ['sm', 'transformer'] as const)
  test(kind + ' uses one projection for keyboard, GPU picks and orthographic fallback', () => {
    const g = defaultGeometry(kind),
      parts = assemblyParts(kind, g)
    const machine = { kind, id: 'demo', revision: '1', frame: 'Z_UP_MM' as const, parts }
    const model = buildAssembly(machine, g)
    const view = defaultView(kind)
    view.explode = 0
    const p = projection(model, machine),
      selected = kind === 'sm' ? 'rotor.field' : 'winding.lv'
    const width = 420,
      height = 300
    p.update(view, width, height, [])
    const visible = p.pick(new Vector2(0, 0))
    assert.ok(visible)
    view.hidden = [visible!.id]
    p.update(view, width, height, [])
    assert.notEqual(p.pick(new Vector2(0, 0))?.id, visible!.id)
    const hiddenBefore = [...view.hidden]
    p.update(view, width, height, [visible!.id], true)
    assert.ok(p.anchor(visible!.id))
    assert.deepEqual(view.hidden, hiddenBefore)
    view.hidden = []
    view.isolated = [selected]
    view.explode = 0.82
    p.update(view, width, height, [selected])
    const anchor = p.anchor(selected)!
    assert.ok(anchor)
    assert.equal(p.pick(anchor)?.id, selected)
    const pixels = raster(model.meshes, p.camera, width, height)
    assert.ok(pixels.some((n, i) => i % 4 === 3 && n > 0))
    view.cut = 'x'
    view.offset = 0
    p.update(view, width, height, [selected])
    const cut = raster(model.meshes, p.camera, width, height, p.plane)
    assert.notDeepEqual(cut, pixels)
    assert.ok(p.anchor(selected))
    model.dispose()
  })
