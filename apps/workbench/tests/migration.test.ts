import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { builtins, packMachine, preflight } from '../src/domain/catalog'
import { diagnostics, dirty, discard } from '../src/domain/case'
import { machineKey } from '../src/domain/identity'
import { inputSchema } from '../src/domain/schema'
import { activate, project } from '../src/domain/workspace'
import { encodeProject, decodeProject } from '../src/io/project'
import { previewMigration, confirmMigration } from '../src/migration'

const text = (path: string) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8')
const multi = text('cases/migration-windings.json')
const tx = text('cases/migration-transformer.json')
const permanent = text('cases/migration-unsupported.json')
const library = builtins()
test('every supported topology accepts identified coils in arbitrary order and preserves legal zero excitations', () => {
  for (const m of library) {
    const shape =
      m.family === 'tx'
        ? { topology: 'transformer', phases: 1, core: 'shell', arrangement: 'concentric', cooling: 'dry' }
        : { topology: m.topology, phases: m.family === 'dc' ? 0 : 3 }
    const windings = [...m.windings].reverse().map((w) => ({
      id: w.id,
      direction: w.sign,
      turns: w.turns,
      terminals: w.terminals,
      phase: w.phase,
      side: w.side,
      current: { value: 0, unit: 'A' },
    }))
    const source = JSON.stringify({
      format: 'EasyMotorLab.legacy',
      version: 1,
      family: m.family,
      ...shape,
      windings,
      parameters: {},
      description: 'anonymous teaching data',
    })
    const preview = valid(source)
    const { machine, c } = confirmMigration(source, library, preview)
    assert.equal(machine.kind, m.kind)
    assert.deepEqual(c.draft.windings, m.windings)
    assert(
      Object.entries(c.draft.params)
        .filter(([k]) => k.startsWith('source'))
        .every(([, n]) => n === 0),
    )
  }
})
function valid(source: string) {
  const p = previewMigration(source, library)
  assert.deepEqual(p.errors, [])
  return p
}
test('dry-run, confirm, reopen and discard preserve the source, existing revisions and independent field sources', () => {
  const before = JSON.stringify(library)
  const p = valid(multi)
  assert(p.rows.some((r) => r.field === 'legacyColor' && r.action === 'skip'))
  assert(p.rows.some((r) => r.field.includes('ambient') && r.action === 'convert'))
  assert(p.rows.some((r) => r.action === 'default'))
  const { machine, c } = confirmMigration(multi, library, p)
  assert.equal(machine.distribution, 'local')
  assert(!machine.evidence.some((e) => e.level === 'L4' || e.level === 'L3'))
  assert(!JSON.stringify(machine).includes('legacyColor'))
  assert.deepEqual(diagnostics(machine, c), [])
  assert(dirty(c))
  assert.equal(c.draft.params.sourceField, 0)
  assert.equal(c.draft.params.field, 1.35)
  assert.equal(c.draft.params.sourceB, -0.5)
  assert.equal(c.draft.params.sourceC, -0.5)
  assert.equal(c.draft.params.voltage, 380)
  assert.equal(c.draft.params.shaftR, 12)
  assert.equal(c.draft.params.ambient, 20)
  const b = c.draft.windings.find((w) => w.id === 'stator.armature.B')!
  assert.equal(b.sign, -1)
  assert.deepEqual(b.terminals, ['V2', 'V1'])
  assert.equal(c.draft.windings.find((w) => w.id === 'rotor.field')!.turns, 580)
  assert.equal(machineKey(machine), p.targetKey)
  const reopened = preflight(packMachine(machine), library)
  assert.equal(reopened.errors.length, 0)
  assert.equal(reopened.redistributable, false)
  assert.deepEqual(inputSchema.parse(JSON.parse(JSON.stringify(c.draft))), c.draft)
  discard(c)
  assert.deepEqual(c.committed, c.draft)
  assert.equal(JSON.stringify(library), before)
  assert.equal(text('cases/migration-windings.json'), multi)
})
test('source change, repeated confirmation and target conflict never overwrite an existing revision', () => {
  const p = valid(multi)
  const { machine } = confirmMigration(multi, library, p)
  const target = [...library, machine]
  assert.throws(() => confirmMigration(tx, library, p))
  assert.throws(() => confirmMigration(multi, target, p))
  assert(previewMigration(multi, target).errors.length)
  assert(previewMigration(multi, [...library, { ...machine, name: '冲突' }]).errors.length)
  const withoutBuiltins = previewMigration(multi, [])
  assert(withoutBuiltins.errors.length)
})
test('new local draft reopens in a real project without changing the previous revision or copying old results', () => {
  const w = project()
  const old = w.library.find((m) => m.kind === 'sm')!
  const previous = activate(w, machineKey(old))!
  const state = structuredClone(previous.c)
  const { machine, c } = confirmMigration(multi, w.library, previewMigration(multi, w.library))
  w.library.push(machine)
  const current = activate(w, machineKey(machine), 'keep')!
  current.c = c
  const reopened = decodeProject(encodeProject(w))
  assert(!reopened.readOnly)
  assert.equal(reopened.active, machineKey(machine))
  assert.deepEqual(reopened.sessions[machineKey(old)].c, state)
  const migrated = reopened.sessions[machineKey(machine)]
  assert.deepEqual(migrated.c, c)
  assert.equal(migrated.runs.length, 0)
  assert.equal(migrated.lab.records.length, 0)
  assert(dirty(migrated.c))
})
test('known outer format remains visible when the topology cannot match', () => {
  const p = previewMigration(permanent, library)
  assert.equal(p.format, 'EasyMotorLab.legacy')
  assert.equal(p.version, '1')
  assert.equal(p.family, 'sm')
  assert(p.errors.some((e) => e.field === 'JSON.topology'))
})
test('versioned SM4 schema imports explicit geometry, turns, circuit values and motor case without legacy output', () => {
  for (const file of ['assets/machines/sm4/machine.json', 'cases/sm4-vcurve.json']) {
    const source = text(file)
    const p = valid(source)
    const { machine, c } = confirmMigration(source, library, p)
    assert.equal(machine.kind, 'sm')
    assert.equal(c.revision, 1)
    assert.deepEqual(diagnostics(machine, c), [])
    if (file.includes('machine.json')) {
      assert(p.rows.some((r) => r.field === 'geometry_mm.pole_shoe_r' && r.target?.includes('rotorR')))
      assert(p.rows.some((r) => r.field === 'winding.turns_per_pole'))
    } else assert(p.rows.some((r) => r.field === 'field_currents_a' && r.action === 'skip'))
    assert.equal(text(file), source)
  }
})
test('transformer phase count, core, arrangement, and cooling must independently match', () => {
  const p = valid(tx)
  const { c, machine } = confirmMigration(tx, library, p)
  assert.equal(machine.kind, 'transformer')
  assert.equal(c.draft.params.supply, 'lv')
  assert.equal(c.draft.params.sourceLV, 0)
  assert.deepEqual(diagnostics(machine, c), [])
  for (const [key, value] of Object.entries({
    phases: 3,
    core: 'core',
    arrangement: 'sandwich',
    cooling: 'oil',
  })) {
    const result = previewMigration(JSON.stringify({ ...JSON.parse(tx), [key]: value }), library)
    assert(
      result.errors.some((e) => e.field === key),
      key,
    )
  }
})
test('unknown unit, missing phase, conflicting polarity or repeated winding blocks quantitative migration', () => {
  for (const mutate of [
    (s: any) => delete s.windings[0].phase,
    (s: any) => (s.windings[1].phase = 'Q'),
    (s: any) => (s.windings[1].turns = 0),
    (s: any) => (s.windings[2].current.unit = ''),
    (s: any) => (s.parameters.voltage.unit = '?'),
    (s: any) => (s.windings[0].direction = 1),
    (s: any) => (s.windings[1].current.value = null),
    (s: any) => s.windings.push(s.windings[0]),
    (s: any) => s.windings.pop(),
    (s: any) => (s.parameters.field.value = ''),
  ]) {
    const object = JSON.parse(multi)
    mutate(object)
    const raw = JSON.stringify(object)
    const p = previewMigration(raw, library)
    assert(p.errors.length, String(mutate))
    assert(p.rows.some((r) => r.action === 'unresolved'))
    assert.throws(() => confirmMigration(raw, library, p))
  }
})
test('permanent magnets, unknown versions, external content and malformed archives are rejected without echoing private values', () => {
  const invalid = [
    permanent,
    permanent.replace('SPM', 'IPM'),
    '{}',
    '{',
    '[]',
    multi.replace('"version": 1', '"version": 2'),
    ...[
      { script: 'hidden-value' },
      { deep: { path: '../hidden-value' } },
      { token: 'hidden-value' },
      { url: 'https://invalid.example/hidden-value' },
      { data: '<script>hidden-value</script>' },
      { key: 'C:\\hidden-value\\asset.glb' },
      { model: 'IPM' },
    ].map((v) => JSON.stringify({ ...JSON.parse(multi), ...v })),
  ]
  for (const raw of invalid) {
    const p = previewMigration(raw, library)
    assert(p.errors.length, raw.slice(0, 60))
    assert(!JSON.stringify(p).includes('hidden-value'))
    assert(!p.targetKey)
  }
})
