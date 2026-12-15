import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { builtins, initialInput } from '../src/domain/catalog'
import { instantiateSteady } from '../src/runtime/steady'
import { createLab, checkLab, labAction, sample, labTask, labQuality, type LabContext } from '../src/lab'
import { series, reading } from '../src/lab/series'

const bytes = await readFile(new URL('../src/generated/em_web.wasm', import.meta.url))
const solve = await instantiateSteady(Uint8Array.from(bytes).buffer)
const near = (a: number, b: number, dt = 1e-8) => assert.ok(Math.abs(a - b) < dt, a + ' vs ' + b)

for (const preset of builtins()) {
  const { kind, family, defaults } = preset
  test(
    kind + ': measure, replay and independently verify hand-picked points using the production kernel',
    () => {
      const machine = { ...preset, id: 'custom.' + kind, revision: 'lab.wasm' }
      const input = initialInput(machine)
      const ctx: LabContext = { machine, input, lab: createLab(machine), dirty: false }
      const task = labTask(machine)
      const variable = task.variable
      const levels =
        kind === 'sm'
          ? [0.7, 0.8, 0.9, 1, 1.1, 1.15, 1.2, 1.25, 1.3, 1.4, 1.5, 1.6, 1.7]
          : kind === 'round'
            ? [1.02, 1.2]
            : kind === 'transformer'
              ? [97, 154.5]
              : [2.5, 9.3]
      const current = family === 'sm' || family === 'im' ? 'lineCurrent' : 'current'
      function run(level: number, revision: number) {
        input.params[variable] = level
        ctx.run = {
          id: 'run-' + revision,
          status: 'success',
          startedAt: new Date().toISOString(),
          snapshot: {
            machineId: machine.id,
            machineRevision: machine.revision,
            analysis: 'steady',
            model: 'wasm',
            caseName: 'lab',
            revision,
            digest: 'sample-' + revision,
            input: structuredClone(input),
          },
          result: solve(family, kind, input),
        }
      }
      const path = input.wires.pop()!
      assert(checkLab(ctx).some((e) => e.field === 'wires'))
      input.wires.push(path)
      const range = ctx.lab.ranges[current]
      ctx.lab.ranges[current] = 0.001
      assert.deepEqual(checkLab(ctx), [])
      assert(labAction(ctx, 'start'))
      run(levels[0], 0)
      assert(!labQuality(ctx).canRecord)
      assert(!sample(ctx, 'invalid', 'time', '')!.valid)
      assert(labAction(ctx, 'reset'))
      ctx.lab.ranges[current] = range
      assert.deepEqual(checkLab(ctx), [])
      assert(labAction(ctx, 'start'))
      for (const [index, value] of levels.entries()) {
        run(value, index + 1)
        const row = sample(ctx, 'req' + index, 'time', '')!
        assert(row.valid, row.reason)
        const v = row.run.result!.values
        for (const key of Object.keys(v)) assert(row.quantities[key], key + ' must have units and direction')
        if (family !== 'tx') near(v.shaftPower, (v.load * v.speed * 2 * Math.PI) / 60)
        if (kind === 'dc') near(v.voltage, v.emf + v.resistiveDrop + v.brushDrop)
        if (kind === 'im') {
          const ns = (120 * v.frequency) / Number(defaults.poles)
          near(v.slip, (ns - v.speed) / ns)
          near(v.rotorFrequency, Math.abs(v.slip) * v.frequency)
        }
        if (kind === 'sm') {
          near(v.speed, 1500)
          if (value === 0.8) near(v.reactive, 1803.7, 0.01)
          if (value === 1.2) near(v.lineCurrent, 2.596, 0.001)
          if (value === 1.6) near(v.reactive, -1252.97, 0.01)
        }
        if (family === 'tx') {
          near(v.estimatedRfe, v.branchVoltage ** 2 / (v.power - v.primaryCopper))
          near(v.estimatedXm, v.branchVoltage / v.magnetizingCurrent)
          assert(!('speed' in v))
        }
      }
      assert(sample(ctx, 'repeat', 'time', '')!.valid)
      const rows = ctx.lab.records
      assert.equal(rows.length, levels.length + 2)
      assert.equal(reading(rows[1], variable), levels[0])
      assert.equal(rows.at(-1)?.runId, rows.at(-2)?.runId)
      if (kind === 'sm') {
        const [trace] = series(rows, variable, variable, task.dependent)
        assert.deepEqual(trace.crossings, [[1.25, 1.3]])
        near(trace.minCurrent!.run.result!.values.field, 1.25)
        run(1.269, 100)
        assert(sample(ctx, 'extra', 'time', '')!.valid)
        const [changed] = series(rows, variable, variable, task.dependent)
        assert.notDeepEqual(trace.crossings, changed.crossings)
      }
      const latest = rows.at(-1)!
      const failed = structuredClone(latest)
      failed.valid = false
      delete failed.run.result
      assert.equal(
        reading(failed, current),
        undefined,
        'hidden draft fields must not appear as failed readings',
      )
      assert.equal(reading(failed, 'speed'), undefined)
    },
  )
}

test('transformer independent reading check: ordinary data, open limits and inconsistent inputs', () => {
  const estimate = (voltage: number, current: number, power: number) =>
    solve('tx', 'transformer', {
      params: { secondary: 'estimate', voltage, current, power },
      windings: [],
      wires: [],
    })
  const v = estimate(100, 0.5, 30).values
  near(v.ironCurrent, 0.3)
  near(v.magnetizingCurrent, 0.4)
  near(v.estimatedRfe, 100 / 0.3)
  near(v.estimatedXm, 250)
  assert.equal(estimate(100, 0.5, 0).values.estimatedRfe, undefined)
  assert.equal(estimate(100, 0.5, 50).values.estimatedXm, undefined)
  assert.throws(() => estimate(0, 0.5, 0), { field: 'voltage' })
  assert.throws(() => estimate(100, 0.5, 51), { field: 'power' })
})
