import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { builtins, initialInput, preflight, packMachine, acceptPack } from '../src/domain/catalog'
import { createCase, editWinding, change } from '../src/domain/case'
import { snapshotPreset, presetDefaults, userPreset } from '../src/domain/presets'
import { machineKey, digest } from '../src/domain/identity'
import { openDesk } from '../src/domain/workspace'
import { instantiateSteady } from '../src/runtime/steady'
import { makeEngine } from '../src/field/engine'
import { runField } from '../src/field/compute'
import { storeImport, storedImport, forgetImport } from '../src/io/library'

const read = (file: string) =>
  Uint8Array.from(readFileSync(new URL('../src/generated/' + file, import.meta.url))).buffer
const solve = await instantiateSteady(read('em_web.wasm'))
const engine = await makeEngine(new Uint8Array(read('em_field.wasm')))

for (const machine of builtins())
  test(
    machine.kind + ' creates a different same-name machine from a draft, then runs both real kernels',
    () => {
      const c = createCase(machine)
      change(machine, c, 'stack', Number(machine.defaults.stack) + 4)
      const w = c.draft.windings[1]
      editWinding(c, w.id, { turns: w.turns + 1, sign: -1, terminals: [...w.terminals].reverse() })
      const before = digest([machine, c])
      const form = presetDefaults(machine, c.draft)
      const defaults = snapshotPreset(machine, c.draft, form, [machine])
      assert.deepEqual(preflight(packMachine(defaults), [machine]).errors, [])
      const created = snapshotPreset(
        machine,
        c.draft,
        { ...form, name: machine.name, id: 'course.' + machine.kind, revision: 'r2' },
        [machine],
      )
      assert.equal(digest([machine, c]), before)
      assert.ok(userPreset(created))
      assert.equal(created.name, machine.name)
      assert.equal(created.distribution, 'local')
      assert.equal(created.defaults.stack, c.draft.params.stack)
      assert.equal(created.windings[1].sign, -1)
      assert.deepEqual(created.windings[1].terminals, w.terminals)
      assert.ok(!created.evidence.some((e) => ['L3', 'L4'].includes(e.level)))
      assert.notDeepEqual(created.parts, machine.parts)
      const preview = preflight(packMachine(created), [machine])
      assert.deepEqual(preview.errors, [])
      assert.deepEqual(preview.restricted, {})
      assert.equal(preview.redistributable, false)
      const next = openDesk(acceptPack(preview, [machine])[1])
      assert.equal(next.lab.records.length, 0)
      assert.equal(next.runs.length, 0)
      const input = next.c.committed
      const result = solve(created.family, created.kind, input)
      assert.ok(Math.abs(result.values.balanceError) < 1e-6)
      assert.ok(runField(engine, created.kind, input, () => {}).residual <= 1e-8)
      assert.ok(
        userPreset(
          snapshotPreset(created, input, { ...presetDefaults(created, input), revision: 'r3' }, [
            machine,
            created,
          ]),
        ),
      )
    },
  )

test('duplicate identities, unsupported configurations and unverified assets cannot overwrite a preset', () => {
  const library = builtins()
  const sm = library.find((m) => m.kind === 'sm')!
  const input = initialInput(sm)
  const options = presetDefaults(sm, input)
  assert.throws(
    () => snapshotPreset(sm, input, { ...options, id: sm.id, revision: sm.revision }, library),
    /已存在/,
  )
  for (const key of ['bad name', 'constructor', '../x', ''])
    assert.throws(() => snapshotPreset(sm, input, { ...options, id: key }, library))
  assert.throws(() => snapshotPreset(sm, { ...input, wires: [] }, options, library))
  const m = snapshotPreset(sm, input, options, library)
  const tampered = structuredClone(m)
  tampered.parts[0].role = 'external description'
  assert.ok(!userPreset(tampered))
  assert.throws(() => snapshotPreset(tampered, input, options, library))
  const missing = structuredClone(sm)
  delete missing.defaults.muIron
  assert.throws(() => snapshotPreset(missing, input, options, library))
  const wrong = structuredClone(input)
  wrong.windings[0].terminals.reverse()
  assert.throws(() => snapshotPreset(sm, wrong, options, library))
  assert.throws(() =>
    snapshotPreset(sm, input, { ...options, ratings: { ...options.ratings, power: 0 } }, library),
  )
})

test('nominal values remain distinct from operating points and follow the winding ratio or pole count', () => {
  const library = builtins()
  const tx = library.find((m) => m.family === 'tx')!
  const input = initialInput(tx)
  input.windings.find((w) => w.side === 'lv')!.turns = 176
  input.params.voltage = 74
  const options = presetDefaults(tx, input)
  const custom = snapshotPreset(
    tx,
    input,
    { ...options, ratings: { ...options.ratings, power: 1250 } },
    library,
  )
  assert.equal(custom.ratings.voltage, 220)
  assert.equal(custom.ratings.lvVoltage, 88)
  assert.equal(custom.ratings.current, 1250 / 220)
  assert.equal(custom.ratings.lvCurrent, 1250 / 88)
  const im = library.find((m) => m.family === 'im')!
  const c = createCase(im)
  change(im, c, 'poles', 6)
  const other = snapshotPreset(im, c.draft, presetDefaults(im, c.draft), library)
  assert.ok(other.ratings.speed > 900 && other.ratings.speed < 1000)
  assert.match(other.variant, /6 极/)
  assert.equal(other.defaults.poles, 6)
})

test('a project with a smaller library cannot overwrite or remove a conflicting copy in local storage', () => {
  const source = builtins()[0],
    input = initialInput(source)
  const preset = snapshotPreset(source, input, presetDefaults(source, input), [source])
  const db = new Map<string, string>()
  const storage = {
    getItem: (k: string) => db.get(k) ?? null,
    setItem: (k: string, v: string) => db.set(k, v),
    removeItem: (k: string) => db.delete(k),
  }
  assert.ok(storeImport(preset, storage))
  assert.ok(storeImport(preset, storage))
  assert.ok(storedImport(preset, storage))
  assert.equal(db.size, 1)
  const replacement = { ...preset, name: '另一个实验' }
  assert.throws(() => storeImport(replacement, storage), /冲突/)
  assert.equal(storedImport(replacement, storage), false)
  assert.throws(() => forgetImport(replacement, storage))
  assert.ok(storedImport(preset, storage))
  assert.equal(machineKey(preset), machineKey(replacement))
  forgetImport(preset, storage)
  assert.equal(db.size, 0)
})
