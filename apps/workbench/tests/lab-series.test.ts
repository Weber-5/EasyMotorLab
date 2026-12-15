import test from 'node:test'
import assert from 'node:assert/strict'
import { series, powerFactorSense } from '../src/lab/series'
import type { Observation } from '../src/lab/session'

function point(
  id: number,
  field: number,
  lineCurrent: number | undefined,
  reactive: number,
  load = 10,
  valid = true,
) {
  return {
    id: String(id),
    experiment: 'sm.v',
    valid,
    sequence: id,
    run: {
      snapshot: {
        machineId: 'sm',
        machineRevision: 'r1',
        model: 'v1',
        input: {
          params: { field, load, voltage: 380 },
          wires: [],
          windings: [],
        },
      },
      result: lineCurrent === undefined ? undefined : { values: { field, lineCurrent, reactive } },
    },
  } as unknown as Observation
}

test('V curve uses unrounded raw values, identifies only adjacent sign changes and sampled minimum', () => {
  const one = point(1, 1.25, 2.567, 67.55)
  const two = point(2, 1.3, 2.572, -122.23)
  const points = [two, one, point(3, 1.2, 2.596, 257.8), point(4, 1.25, 2.567, 67.55)]
  const groups = series(points, 'field', 'field', 'lineCurrent')
  assert.equal(groups.length, 1)
  assert.equal(groups[0].minCurrent?.id, '1')
  assert.deepEqual(groups[0].crossings, [[1.25, 1.3]])
  assert.deepEqual(
    groups[0].points.map((p) => p.row.id),
    ['3', '1', '4', '2'],
  )
  assert.deepEqual(
    points.map((p) => p.id),
    ['2', '1', '3', '4'],
  )
  assert.equal(series([one], 'field', 'field', 'lineCurrent')[0].crossings.length, 0)
  assert.equal(powerFactorSense(67.55), '滞后')
  assert.equal(powerFactorSense(-122.23), '超前')
  assert.equal(powerFactorSense(0), '单位功率因数')
  assert.equal(powerFactorSense(undefined), '')
})

test('invalid samples split traces even without a vertical coordinate, different loads do not mix', () => {
  const readings = [
    point(1, 1.3, 2.57, -122),
    point(2, 1.25, 2.567, 67),
    point(3, 1.26, undefined, 0, 10, false),
    point(4, 1.3, 2.3, -77, 8),
    point(5, 1.27, 5, 34, 10, false),
  ]
  const [one, two] = series(readings, 'field', 'field', 'lineCurrent')
  assert.deepEqual(one.crossings, [])
  assert.equal(one.segments.length, 2)
  assert.equal(one.points.filter((p) => !p.row.valid && p.y !== undefined).length, 1)
  assert.equal(two.points.length, 1)
})
