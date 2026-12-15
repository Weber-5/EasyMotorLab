import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildDiagram, project, rotate, angle, type Complex, type Diagram } from '../src/electrical/vectors'

test('joint rotation preserves closure, quadrant, lengths and full-precision source coordinates', () => {
  const data = JSON.parse(readFileSync(new URL('../../../cases/sm4-result.json', import.meta.url), 'utf8'))
  for (const { vectors: v } of data.points) {
    const vectors = {
      U: v.v,
      I: v.current,
      Id: v.i_d,
      Iq: v.i_q,
      E: v.emf,
      RaI: v.ri,
      XdId: v.jxd_id,
      XqIq: v.jxq_iq,
    }
    const original = JSON.stringify(vectors)
    const diagram = buildDiagram('sm', vectors, 'running', 'phase')
    for (const ref of Object.values(vectors) as Complex[]) {
      const segments = rotate(diagram, ref)
      for (const key of ['U', 'I']) {
        const target = segments.find((s) => s.id === key)!
        const end = segments.find((s) => s.id === (key === 'U' ? 'XqIq' : 'guide-Iq'))!
        assert.ok(Math.hypot(target.to[0] - end.to[0], target.to[1] - end.to[1]) < 1e-10)
      }
      for (const id of ['Id', 'Iq']) {
        assert.ok(segments.find((s) => s.id === id)!.from.every((v) => v === 0))
      }
      assert.equal(JSON.stringify(vectors), original)
      const plot = project(segments, 480, 320, 1, 'U')
      for (const s of plot.lines) {
        assert.ok(s.from.concat(s.to).every(Number.isFinite))
      }
    }
    assert.equal(angle([0, 0]), undefined)
    assert.throws(() => rotate(diagram, [0, 0]))
  }
})
test('delta winding current and corresponding line current have distinct terminal names', () => {
  const phase: Complex = [1, 0]
  const vectors = {
    UA: phase,
    UB: phase,
    UC: phase,
    UAB: phase,
    UBC: phase,
    UCA: phase,
    IA: phase,
    IB: phase,
    IC: phase,
    IAB: phase,
    IBC: phase,
    ICA: phase,
  }
  const winding = buildDiagram('im', vectors, 'sequence', 'phase')
  assert.deepEqual(
    winding.map((v) => v.name),
    ['UAB', 'UBC', 'UCA', 'IAB', 'IBC', 'ICA'],
  )
  const line = buildDiagram('im', vectors, 'sequence', 'line')
  assert.deepEqual(
    line.map((v) => v.name),
    ['UAB', 'UBC', 'UCA', 'IA', 'IB', 'IC'],
  )
})
test('arbitrary chains are not tied to a particular model, screen y points down only in projection', () => {
  const diagram: Diagram = [
    { id: 'P', name: 'P', unit: 'V', vector: [2, 5] },
    { id: 'Q', name: 'Q', unit: 'V', vector: [3, -1], start: [2, 5] },
    { id: 'I', name: 'I', unit: 'A', vector: [0, 0] },
  ]
  const segments = rotate(diagram, [1, 0])
  assert.deepEqual(segments[1].to, [5, 4])
  const point = project(segments, 480, 320, 1, 'P')
  assert.ok(point.lines[0].from[1] > point.lines[0].to[1])
  assert.ok(point.scales.A > 0 && point.scales.V > 0)
})
