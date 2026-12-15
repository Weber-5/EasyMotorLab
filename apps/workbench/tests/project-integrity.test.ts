import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { project, activate } from '../src/domain/workspace'
import { digest, machineKey } from '../src/domain/identity'
import { inputHash, prepare } from '../src/runtime/jobs'
import { instantiateSteady } from '../src/runtime/steady'
import { checkLab, labAction, sample } from '../src/lab'
import { encodeProject, decodeProject } from '../src/io/project'

const wasm = readFileSync(new URL('../src/generated/em_web.wasm', import.meta.url))
const solve = await instantiateSteady(Uint8Array.from(wasm).buffer)
const now = '2026-12-15T00:00:00.000Z'

function experiment() {
  const w = project()
  const m = w.library.find((m) => m.kind === 'sm')!
  const d = activate(w, machineKey(m))!
  const snapshot = prepare(m, d.c, 'steady')
  const run = {
    id: 'run1',
    snapshot,
    status: 'success' as const,
    startedAt: now,
    result: solve(m.family, m.kind, snapshot.input),
  }
  d.runs.push(run)
  const ctx = { machine: m, lab: d.lab, input: d.c.committed, run, dirty: false }
  assert.deepEqual(checkLab(ctx), [])
  assert.ok(labAction(ctx, 'start'))
  const row = sample(ctx, 'request1', now, '')!
  assert.ok(row.valid)
  return { w, d, row, run }
}

function rewrite(bytes: Uint8Array, edit: (index: any, d: any) => void) {
  const entries = unzipSync(bytes)
  const index = JSON.parse(strFromU8(entries['project.json']))
  edit(index, index.data.sessions[index.data.active])
  index.sha256 = digest(index.data)
  entries['project.json'] = strToU8(JSON.stringify(index))
  return zipSync(entries)
}

test('save checks the physical references and never mutates live data on rejection', () => {
  for (const damage of [
    ({ d }: ReturnType<typeof experiment>) => d.runs.pop(),
    ({ row }: ReturnType<typeof experiment>) => {
      row.ranges.lineCurrent = 1
    },
    ({ row }: ReturnType<typeof experiment>) => {
      row.run.result!.values.power = 2
    },
    ({ row, run }: ReturnType<typeof experiment>) => {
      delete run.result.values.lineCurrent
      delete row.run.result!.values.lineCurrent
    },
    ({ w }: ReturnType<typeof experiment>) => {
      w.active = 'unknown'
    },
  ]) {
    const state = experiment()
    damage(state)
    const before = JSON.stringify(state.w)
    assert.throws(() => encodeProject(state.w))
    assert.equal(JSON.stringify(state.w), before)
  }
})

test('a matching manifest cannot promote a damaged measurement or stale result to valid', () => {
  const bytes = encodeProject(experiment().w)
  for (const damage of [
    (d: any) => {
      delete d.lab.records[0].ranges.lineCurrent
    },
    (d: any) => {
      d.lab.records[0].ranges.power = 0
    },
    (d: any) => {
      d.lab.records[0].ranges.lineCurrent = 1
    },
    (d: any) => {
      d.lab.records[0].reason = '超量程'
    },
    (d: any) => {
      d.lab.records[0].quantities.lineCurrent.unit = 'V'
    },
    (d: any) => {
      for (const r of [d.runs[0], d.lab.records[0].run]) delete r.result.values.lineCurrent
    },
    (d: any) => {
      for (const r of [d.runs[0], d.lab.records[0].run]) r.result.values.balanceError = 1
    },
    (d: any) => {
      for (const r of [d.runs[0], d.lab.records[0].run]) r.result.values.power = 200
    },
    (d: any) => {
      for (const r of [d.runs[0], d.lab.records[0].run]) delete r.result.vectors.U
    },
    (d: any) => {
      d.c.committed.params.field = 1.5
      d.c.draft.params.field = 1.5
    },
  ]) {
    const w = decodeProject(rewrite(bytes, (_, d) => damage(d)))
    const desk = w.sessions[w.active!]
    assert.ok(w.readOnly, damage.toString())
    assert.ok(w.warnings.length > 0)
    assert.equal(desk.lab.phase, 'setup')
    assert.equal(desk.lab.records[0].valid, false)
    assert.throws(() => encodeProject(w))
  }
})

test('a deliberately invalid overrange attempt stays available without being promoted', () => {
  const { w, row } = experiment()
  row.ranges.lineCurrent = 1
  row.valid = false
  row.reason = '超量程'
  const loaded = decodeProject(encodeProject(w))
  assert.equal(loaded.readOnly, false)
  assert.deepEqual(loaded.sessions[loaded.active!].lab.records[0], row)
})

test('unknown additive fields in a newer major version open only as a read-only projection', () => {
  const bytes = rewrite(encodeProject(experiment().w), (index, d) => {
    index.version = 5
    d.machine.extraSetting = 'future'
    d.c.committed.anotherSetting = 42
    d.runs[0].snapshot.input.extraInput = true
    index.data.library.forEach((m: any) => (m.extraSetting = 'future'))
  })
  const w = decodeProject(bytes)
  assert.equal(w.readOnly, true)
  assert.equal(w.sessions[w.active!].lab.records.length, 1)
  assert.equal(w.sessions[w.active!].lab.phase, 'setup')
  assert.throws(() => encodeProject(w))
})

test('invalid view state is isolated before the user opens a drawing, trace or phasor', () => {
  const bytes = rewrite(encodeProject(experiment().w), (_, d) => {
    d.states.field = { frame: -12, point: -1, path: { kind: 'circle', count: 1e9 } }
    d.states.electrical = { unit: 'invalid', zoom: 'x' }
    d.states.lab = { x: 'not-a-quantity' }
    d.states.assembly = { view: { hidden: 42 } }
    d.archivedPaths = { missing: { frame: 0 } }
    d.reviewRunId = 'missing'
  })
  const w = decodeProject(bytes)
  const d = w.sessions[w.active!]
  assert.ok(w.warnings.length > 0)
  assert.equal(d.states.field.path, undefined)
  assert.equal(d.states.electrical.unit, undefined)
  assert.equal(d.states.lab.x, undefined)
  assert.equal(d.states.assembly.view, undefined)
  assert.equal(d.reviewRunId, undefined)
  assert.equal(d.archivedPaths?.missing, undefined)
})

test('binary data and manifest have independent integrity and size checks', () => {
  const bytes = encodeProject(experiment().w)
  const files = unzipSync(bytes)
  const unused = 'data/' + '0'.repeat(64) + '.bin'
  assert.throws(() => decodeProject(zipSync({ ...files, [unused]: new Uint8Array([1, 2, 3, 4]) })))
  assert.throws(() => decodeProject(bytes.slice(0, bytes.length - 10)))
  const malformed = rewrite(bytes, (_, d) => {
    d.states.assembly.unexpected = { $binary: 'x', type: 'f64' }
  })
  assert.throws(() => decodeProject(malformed))
})

test('all five shipped devices keep legal trials, including open and zero-load limits', () => {
  const w = project()
  for (const m of w.library) {
    const d = activate(w, machineKey(m), 'keep')!
    if (m.kind === 'dc') d.c.committed.params.load = d.c.draft.params.load = 0
    if (m.kind === 'im') d.c.committed.params.load = d.c.draft.params.load = 0
    const snapshot = prepare(m, d.c, 'steady')
    const run = {
      id: crypto.randomUUID(),
      startedAt: now,
      status: 'success' as const,
      snapshot,
      result: solve(m.family, m.kind, snapshot.input),
    }
    d.runs.push(run)
    const ctx = { machine: m, input: snapshot.input, run, lab: d.lab, dirty: false }
    assert.deepEqual(checkLab(ctx), [])
    assert.ok(labAction(ctx, 'start'))
    assert.ok(sample(ctx, 'request1', now, '')?.valid)
  }
  const loaded = decodeProject(encodeProject(w))
  assert.deepEqual(loaded.warnings, [])
  assert.equal(loaded.readOnly, false)
  for (const desk of Object.values(loaded.sessions)) {
    assert.ok(desk.lab.records[0].valid)
    assert.equal(desk.lab.phase, 'setup')
  }
})

test('a field with a shifted axis, wrong source or wrong actuator position cannot accompany valid observations', async () => {
  const { makeEngine } = await import('../src/field/engine')
  const { runField } = await import('../src/field/compute')
  const { w, d } = experiment()
  const engine = await makeEngine(readFileSync(new URL('../src/generated/em_field.wasm', import.meta.url)))
  const snapshot = prepare(d.machine, d.c, 'field')
  const frame = runField(engine, d.machine.kind, snapshot.input, () => {})
  d.runs.push({ id: 'field1', startedAt: now, status: 'success', snapshot, result: { frames: [frame] } })
  const bytes = encodeProject(w)
  for (const edit of [
    (f: any) => {
      f.axisX[1] = f.axisX[0]
    },
    (f: any) => {
      f.axisY.pop()
    },
    (f: any) => {
      f.currents[1] = 5
    },
    (f: any) => {
      f.zones[0].mu = 2
    },
    (f: any) => {
      f.angleDeg = 10
    },
    (f: any) => {
      f.refinement = 4
    },
  ]) {
    const next = decodeProject(rewrite(bytes, (_, desk) => edit(desk.runs[1].result.frames[0])))
    assert.ok(next.readOnly, edit.toString())
    const broken = next.sessions[next.active!].runs[1]
    assert.equal(broken.status, 'failed')
    assert.equal(broken.result, undefined)
  }
  const duplicate = decodeProject(
    rewrite(bytes, (_, desk) => {
      const frames = desk.runs[1].result.frames
      frames.push(frames[0])
    }),
  )
  assert.ok(duplicate.readOnly)
})

test('a missing library reference keeps the embedded historical device and data read-only', () => {
  const next = decodeProject(
    rewrite(encodeProject(experiment().w), (index, d) => {
      index.data.library = index.data.library.filter((m: any) => m.id !== d.machine.id)
    }),
  )
  assert.ok(next.readOnly)
  assert.ok(next.warnings.length)
  assert.equal(next.sessions[next.active!].lab.records.length, 1)
})

test('foreign solver identities, missing meter metadata and cross-device run ID collisions fail closed', () => {
  const { w } = experiment()
  const bytes = encodeProject(w)
  for (const damage of [
    (d: any) => {
      delete d.lab.records[0].ranges
    },
    (d: any) => {
      delete d.lab.records[0].quantities
    },
    (d: any) => {
      for (const r of [d.runs[0], d.lab.records[0].run]) {
        r.snapshot.model = 'em-field.p1.1'
        r.snapshot.digest = inputHash(r.snapshot)
      }
    },
    (d: any) => {
      d.lab.records[0].id = 'other-sample'
    },
  ]) {
    const restored = decodeProject(rewrite(bytes, (_, d) => damage(d)))
    assert.ok(restored.readOnly)
    assert.ok(!restored.sessions[restored.active!].lab.records[0].valid)
  }
  const machine = w.library.find((m) => m.family === 'dc')!
  const d = activate(w, machineKey(machine), 'keep')!
  const snapshot = prepare(machine, d.c, 'steady')
  d.runs.push({
    id: 'run1',
    startedAt: now,
    status: 'success',
    snapshot,
    result: solve(machine.family, machine.kind, snapshot.input),
  })
  assert.throws(() => encodeProject(w))
})
