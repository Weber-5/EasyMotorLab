import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { builtins } from '../src/domain/catalog'
import { openDesk } from '../src/domain/workspace'
import { instantiateSteady } from '../src/runtime/steady'
import { prepare } from '../src/runtime/jobs'
import { checkLab, labAction, sample } from '../src/lab'
import { lessonCheck, lessonFor } from '../src/ui/lessons'
const bytes = readFileSync(new URL('../src/generated/em_web.wasm', import.meta.url))
const solve = await instantiateSteady(Uint8Array.from(bytes).buffer)

for (const m of builtins())
  test(
    m.kind + ' lesson explains only an identified reading and uses the actual complex and scalar data',
    () => {
      const desk = openDesk(m)
      const p = desk.c.committed.params
      if (m.family === 'tx') p.voltage = desk.c.draft.params.voltage = 136.25
      else p.load = desk.c.draft.params.load = 6.321
      if (m.family === 'sm') p.field = desk.c.draft.params.field = 1.33
      const snapshot = prepare(m, desk.c, 'steady')
      const result = solve(m.family, m.kind, snapshot.input)
      const run = {
        id: 's',
        snapshot,
        status: 'success' as const,
        startedAt: new Date().toISOString(),
        result,
      }
      const ctx = { machine: m, input: snapshot.input, lab: desk.lab, run, dirty: false }
      assert.deepEqual(checkLab(ctx), [])
      labAction(ctx, 'start')
      const row = sample(ctx, 'req', run.startedAt, 'private-comment')!
      assert.ok(row.valid)
      const before = JSON.stringify(row)
      const card = lessonFor(m)
      assert.ok(card.procedure.length >= 3 && card.review.length >= 2)
      assert.equal(lessonCheck(m), undefined)
      const check = lessonCheck(m, row)!
      assert.ok(check.explanation && check.expression)
      const v = result.values
      const independent =
        m.family === 'tx'
          ? v.estimatedRfe
          : m.family === 'dc'
            ? v.shaftPower
            : m.family === 'im'
              ? v.slip
              : v.reactive
      assert.ok(Math.abs(check.value - independent) < 1e-8)
      assert.equal(check.sequence, row.sequence)
      assert.ok(!JSON.stringify(check).includes('private-comment'))
      assert.equal(lessonCheck(m, { ...row, valid: false, reason: '超量程' }), undefined)
      assert.equal(lessonCheck({ ...m, revision: 'other' }, row), undefined)
      assert.equal(lessonCheck({ ...m, defaults: { ...m.defaults, voltage: 1 } }, row), undefined)
      assert.equal(JSON.stringify(row), before)
    },
  )
