import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { builtins } from '../src/domain/catalog'
import { openDesk } from '../src/domain/workspace'
import { prepare } from '../src/runtime/jobs'
import { sample, labAction, checkLab } from '../src/lab'
import { instantiateSteady } from '../src/runtime/steady'
import { makeEngine } from '../src/field/engine'
import { runField } from '../src/field/compute'
import { steadyReport, steadyCSV, fieldReport, fieldCSV } from '../src/reports'

const verify = fileURLToPath(new URL('../../../tests/verify_exports.py', import.meta.url))
const hasPython = spawnSync('python', ['-V']).status === 0
function check(report: object, csv: string, valid = true) {
  const result = spawnSync('python', [verify, '--stdin'], {
    input: JSON.stringify({ report, csv }),
    encoding: 'utf8',
  })
  assert.equal(result.status, valid ? 0 : 1, result.stderr)
  if (valid) assert.match(result.stdout, /^PASS/)
}
test(
  'independent Python recomputes raw scalars, complex power, closed paths and line traces, rejects altered values',
  { skip: !hasPython && 'Python 3 is required for independent verification' },
  async () => {
    const read = (s: string) => readFile(new URL(s, import.meta.url))
    const steady = await instantiateSteady(Uint8Array.from(await read('../src/generated/em_web.wasm')).buffer)
    const engine = await makeEngine(
      await read('../../../target/wasm32-unknown-unknown/release/em_field.wasm'),
    )
    const time = '2026-02-01T08:09:00.000Z'
    for (const machine of builtins()) {
      const d = openDesk(machine)
      const snapshot = prepare(machine, d.c, 'steady')
      const run = {
        id: 'test',
        startedAt: time,
        status: 'success' as const,
        snapshot,
        result: steady(machine.family, machine.kind, snapshot.input),
      }
      const ctx = { machine, lab: d.lab, input: d.c.committed, run, dirty: false }
      assert.deepEqual(checkLab(ctx), [])
      assert.ok(labAction(ctx, 'start'))
      assert.ok(sample(ctx, 'one', time, '中文, "内容"\n下一行')?.valid)
      const report = steadyReport(d)
      const csv = steadyCSV(report, new Map([[1, d.lab.records[0].note]]))
      check(report, csv)
      report.records[0].values!.power += 1
      check(report, steadyCSV(report), false)
      const snap = prepare(machine, d.c, 'field')
      const frame = runField(engine, machine.kind, snap.input, () => {})
      d.runs.push({
        id: 'field',
        snapshot: snap,
        status: 'success',
        startedAt: time,
        result: { frames: [frame] },
      })
      const field = fieldReport(
        d,
        'field',
        0,
        machine.kind !== 'transformer'
          ? {
              kind: 'circle',
              startDeg: 12,
              closed: true,
              clockwise: true,
              radiusMm: (Number(snap.input.params.rotorR) + Number(snap.input.params.boreR)) / 2,
              count: 181,
              component: 'Br',
            }
          : {
              kind: 'line',
              component: 'Bt',
              points: [
                [0, 0],
                [0, 10],
                [160, 80],
              ],
              count: 67,
            },
      )
      check(field, fieldCSV(field))
      field.samples[0].value = 1e6
      check(field, fieldCSV(field), false)
    }
  },
)
