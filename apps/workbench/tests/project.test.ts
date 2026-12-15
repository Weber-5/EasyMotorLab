import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate'
import { activate, project, edit, openReview, shown } from '../src/domain/workspace'
import { machineKey } from '../src/domain/identity'
import { prepare } from '../src/runtime/jobs'
import { checkLab, labAction, sample } from '../src/lab'
import { instantiateSteady } from '../src/runtime/steady'
import { makeEngine } from '../src/field/engine'
import { runField } from '../src/field/compute'
import { encodeProject, decodeProject } from '../src/io/project'

async function course() {
  const w = project()
  const wasm = (name: string) =>
    Uint8Array.from(readFileSync(new URL('../src/generated/' + name + '.wasm', import.meta.url))).buffer
  const solve = await instantiateSteady(wasm('em_web'))
  for (const machine of w.library.filter((m) => ['sm', 'transformer'].includes(m.kind))) {
    const s = activate(w, machineKey(machine), 'keep')!
    const input = s.c.committed
    const snapshot = prepare(machine, s.c, 'steady')
    const run = {
      snapshot,
      id: crypto.randomUUID(),
      status: 'success' as const,
      startedAt: new Date().toISOString(),
      result: solve(machine.family, machine.kind, input),
    }
    s.runs.push(run)
    const ctx = { machine, input, run, lab: s.lab, dirty: false }
    assert.deepEqual(checkLab(ctx), [])
    assert.ok(labAction(ctx, 'start'))
    for (const id of ['one', 'two']) sample(ctx, id, new Date().toISOString(), '含逗号,换行\n')
    const failure = {
      ...run,
      id: crypto.randomUUID(),
      status: 'failed' as const,
      result: undefined,
      error: { code: 'NO_STEADY_POINT', field: 'load', message: '无解' },
    }
    s.runs.push(failure)
    sample({ ...ctx, run: failure }, 'bad', new Date().toISOString(), '')
    const field = runField(await makeEngine(wasm('em_field')), machine.kind, input, () => {})
    s.runs.push({
      snapshot: prepare(machine, s.c, 'field'),
      id: crypto.randomUUID(),
      status: 'success',
      startedAt: new Date().toISOString(),
      result: { frames: [field] },
    })
    s.states.field.frame = 0
    edit(s, machine.family === 'sm' ? 'field' : 'voltage', '')
  }
  return w
}
test('multi-device round trip retains typed meshes, original history, duplicates, failure and invalid draft', async () => {
  const original = await course()
  const loaded = decodeProject(encodeProject(original))
  assert.equal(loaded.readOnly, false)
  assert.deepEqual(loaded.warnings, [])
  assert.equal(loaded.active, original.active)
  for (const [key, d] of Object.entries(loaded.sessions)) {
    assert.equal(d.lab.records.length, 3)
    assert.deepEqual(d.lab.records, original.sessions[key].lab.records)
    assert.equal(d.lab.records[2].valid, false)
    assert.equal(d.lab.phase, 'setup')
    const mesh = d.runs[2].result
    assert.ok(mesh && 'frames' in mesh)
    assert.ok(mesh.frames[0].az instanceof Float64Array)
    assert.deepEqual(mesh, original.sessions[key].runs[2].result)
    assert.deepEqual(d.c, original.sessions[key].c)
    openReview(d, d.lab.records[0].id)
    assert.deepEqual(shown(d), d.c.committed)
    openReview(d)
    assert.deepEqual(shown(d), d.c.draft)
  }
  const again = decodeProject(encodeProject(loaded))
  assert.equal(again.sessions[loaded.active!].lab.records.length, 3)
})
test('future projects cannot be overwritten and untrusted measurement data cannot be reused', async () => {
  const w = await course()
  const files = unzipSync(encodeProject(w))
  const index = JSON.parse(strFromU8(files['project.json']))
  files['project.json'] = strToU8(JSON.stringify({ ...index, version: 11 }))
  const future = decodeProject(zipSync(files))
  assert.ok(future.readOnly && future.warnings.some((n) => n.includes('版本')))
  assert.throws(() => encodeProject(future))
  files['project.json'] = strToU8(JSON.stringify(index).replace('含逗号', '内容被修改'))
  const invalid = decodeProject(zipSync(files))
  assert.ok(invalid.readOnly)
  assert.ok(invalid.sessions[w.active!].lab.records.every((row) => !row.valid))
  const buffer = Object.keys(files).find((p) => p.endsWith('.bin'))!
  delete files[buffer]
  assert.throws(() => decodeProject(zipSync(files)), /场|数据/)
  assert.throws(() => decodeProject(zipSync({ ...files, 'unsafe.py': strToU8('x') })), /文件/)
})
