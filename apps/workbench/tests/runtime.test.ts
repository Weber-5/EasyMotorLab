import { test } from 'node:test'
import assert from 'node:assert/strict'
import { builtins } from '../src/domain/catalog'
import { copy, createCase, change, commit } from '../src/domain/case'
import {
  Jobs,
  prepare,
  latest,
  compare,
  type Execute,
  type LabRun,
  type ResultEvent,
} from '../src/runtime/jobs'
import type { SteadyResult } from '../src/domain/types'

const machine = builtins().find((m) => m.kind === 'sm')!
const empty = () => prepare(machine, createCase(machine), 'steady')
const success = (n: number, seq = 2): ResultEvent => ({
  seq,
  type: 'success',
  result: { values: { current: n }, vectors: {}, notes: [] },
})
const tick = () => new Promise((resolve) => setTimeout(resolve, 1))
function harness() {
  const events = new Map<string, (e: ResultEvent) => void>()
  const stopped: string[] = []
  const execute: Execute = (request, send) => {
    events.set(request.id, send)
    return () => {
      stopped.push(request.id)
    }
  }
  return { jobs: new Jobs(execute), events, stopped, history: [] as LabRun[] }
}

test('two active calculations and a queued request cancel in isolation, success wins if already committed', async () => {
  const { jobs, events, stopped, history } = harness()
  const [a, b, c] = [1, 2, 3].map(() => jobs.submit(history, machine, empty()))
  await tick()
  assert.equal(c.status, 'queued')
  assert.equal(a.status, 'running')
  assert.throws(() => jobs.cancel('foreign'), /权限/)
  jobs.cancel(c.id)
  jobs.cancel(c.id)
  jobs.cancel(a.id)
  jobs.cancel(a.id)
  assert.equal(a.status, 'cancelling')
  events.get(a.id)!(success(8))
  events.get(b.id)!(success(1))
  jobs.cancel(b.id)
  await tick()
  assert.equal(a.status, 'cancelled')
  assert.equal(c.status, 'cancelled')
  assert.equal(a.result, undefined)
  assert.equal(b.status, 'success')
  assert.deepEqual(stopped, [a.id])
  assert.equal(events.has(c.id), false)
})
test('monotone progress, late results and duplicate completions never replace the newest revision', async () => {
  const { jobs, events, history } = harness()
  const c = createCase(machine)
  const a = jobs.submit(history, machine, prepare(machine, c, 'steady'))
  change(machine, c, 'field', '1.50')
  assert.equal(latest(history, c, 'steady'), undefined)
  commit(machine, c)
  const b = jobs.submit(history, machine, prepare(machine, c, 'steady'))
  assert.equal(a.snapshot.input.params.field, 1.2)
  assert.ok(Object.isFrozen(a.snapshot.input.params))
  await tick()
  events.get(a.id)!({ type: 'progress', seq: 3, stage: '计算', done: 4, total: 10 })
  events.get(a.id)!({ type: 'progress', seq: 2, stage: '建域', done: 2, total: 10 })
  assert.equal(a.progress?.done, 4)
  events.get(b.id)!(success(3))
  events.get(b.id)!(success(4, 4))
  events.get(a.id)!(success(8, 5))
  assert.equal((latest(history, c, 'steady')?.result as SteadyResult).values.current, 3)
  assert.equal(history.length, 2)
  assert.equal(a.status, 'success')
})
test('failures are isolated and recoverable. Closing cleans up only the active classroom', async () => {
  const { jobs, events, history, stopped } = harness()
  const a = jobs.submit(history, machine, empty())
  await tick()
  events.get(a.id)!({
    type: 'failure',
    seq: 1,
    error: { code: 'NUMERIC', field: 'field', message: '输入无解' },
  })
  const b = jobs.submit(history, machine, empty())
  await tick()
  assert.equal(a.status, 'failed')
  assert.equal(a.error?.code, 'NUMERIC')
  jobs.dispose()
  await tick()
  assert.equal(b.status, 'cancelled')
  assert.deepEqual(stopped, [b.id])
})
test('matching excitation is insufficient to join a steady observation to an independent field', () => {
  const steady = empty(),
    field = prepare(machine, createCase(machine), 'field')
  const info = compare(steady, field)
  assert.equal(info.match, false)
  assert.ok(info.differences.some((d) => d.key === 'analysis'))
  const rearranged = copy(steady)
  rearranged.input.params = Object.fromEntries(Object.entries(rearranged.input.params).reverse())
  assert.ok(compare(steady, rearranged).match)
  rearranged.input.params.frequency = 60
  assert.equal(compare(steady, rearranged).match, false)
  rearranged.input.params.frequency = 50
  rearranged.model = ''
  assert.equal(compare(steady, rearranged).match, false)
  assert.notEqual(field.digest, steady.digest)
})
