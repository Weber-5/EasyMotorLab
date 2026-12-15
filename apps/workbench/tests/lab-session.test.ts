import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createLab,
  checkLab,
  experimentIds,
  checkSetup,
  labAction,
  labLocked,
  sample,
  invalidateLab,
  labQuality,
  teachingRatings,
  devicePorts,
  defaultWires,
  labTask,
} from '../src/lab/index'
import type { LabContext } from '../src/lab/index'
import type { Machine, Params, SectionKind } from '../src/domain/types'

export function example(kind: SectionKind = 'sm'): LabContext {
  const defaults: Params = {
    dc: { voltage: 220, excitation: 'separate', fieldVoltage: 220, given: 'load', load: 10 },
    im: { voltage: 380, frequency: 50, connection: 'Y', sequence: 'ABC', given: 'load', load: 10 },
    sm: { voltage: 380, frequency: 50, connection: 'Y', sequence: 'ABC', field: 1.2, load: 10 },
    round: { voltage: 380, frequency: 50, connection: 'Y', sequence: 'ABC', field: 1.2, load: 10 },
    transformer: { voltage: 110, frequency: 50, supply: 'lv', secondary: 'open' },
  }[kind]
  const machine = {
    id: kind,
    revision: 'v1',
    kind,
    family: kind === 'transformer' ? 'tx' : kind === 'round' ? 'sm' : kind,
    experiments: experimentIds(kind),
    ports: devicePorts(kind),
    defaults,
    ratings: teachingRatings(kind),
    fields: [],
    assumptions: ['合成测试'],
  } as unknown as Machine
  const input = { params: { ...defaults }, wires: defaultWires(machine, defaults), windings: [] }
  const values = {
    kvlError: 0,
    kclError: 0,
    balanceError: 0,
    voltage: Number(defaults.voltage),
    lineCurrent: 3,
    current: 2,
    field: 1.2,
    fieldVoltage: 72,
    load: 10,
    speed: 1500,
    power: 1700,
    reactive: 200,
    pf: 0.9,
    delta: 12,
    shaftPower: 1570,
    slip: 0.03,
    efficiency: 0.91,
    syncSpeed: 1500,
    rotorFrequency: 1.5,
    gapPower: 1580,
    rotorCopper: 8,
    ironCurrent: 0.1,
    magnetizingCurrent: 0.2,
    estimatedRfe: 100,
    estimatedXm: 100,
  }
  return {
    machine,
    lab: createLab(machine),
    input,
    dirty: false,
    run: {
      id: 'r1',
      status: 'success',
      startedAt: '2026-01-01T00:00:00Z',
      snapshot: {
        analysis: 'steady',
        machineId: machine.id,
        machineRevision: 'v1',
        caseName: 'A',
        revision: 1,
        digest: 'hash',
        model: 'test.v1',
        input: structuredClone(input),
      },
      result: { values, notes: [], vectors: {} },
    },
  }
}

test('all tasks require checks, only prescribed variables are adjustable, history stays frozen', () => {
  for (const kind of ['dc', 'im', 'sm', 'round', 'transformer'] as const) {
    const c = example(kind)
    const task = labTask(c.machine)
    assert.equal(labAction(c, 'start'), false)
    assert.equal(sample(c, 'req1', 'time', ''), undefined)
    assert.deepEqual(checkLab(c), [])
    assert.equal(c.lab.phase, 'checked')
    assert(!labLocked(c.lab, task.variable))
    assert(labLocked(c.lab, kind === 'transformer' ? 'frequency' : 'voltage'))
    assert(labAction(c, 'start'))
    assert(labQuality(c).canRecord)
    const first = sample(c, 'req1', 'time', 'first')!
    assert(first.valid)
    assert.equal(sample(c, 'req1', 'time', 'dup')!.id, first.id)
    const second = sample(c, 'req2', 'time', 'repeat')!
    assert.notEqual(first.id, second.id)
    assert.equal(c.lab.records.length, 2)
    c.run!.result!.values.current = 0
    assert.equal(first.run.result!.values.current, 2)
    c.review = first
    assert(!labQuality(c).canRecord)
    c.review = undefined
    assert(labAction(c, 'pause'))
    assert(!labQuality(c).canRecord)
    assert(labAction(c, 'resume'))
    assert(labAction(c, 'end'))
    assert(!labQuality(c).canRecord)
    assert(labAction(c, 'reset'))
    assert.equal(c.lab.records.length, 2)
    assert.equal(c.lab.phase, 'setup')
  }
})

test('stale, pending, foreign analysis and deleted connections cannot be recorded', () => {
  const c = example()
  checkLab(c)
  labAction(c, 'start')
  c.dirty = true
  assert.equal(sample(c, 'draft', 'time', ''), undefined)
  c.dirty = false
  c.run!.snapshot.analysis = 'field'
  assert.equal(sample(c, 'foreign', 'time', ''), undefined)
  c.run!.snapshot.analysis = 'steady'
  c.run!.status = 'running'
  assert.equal(sample(c, 'pending', 'time', ''), undefined)
  c.run!.status = 'success'
  c.run!.result!.values.balanceError = 0.1
  assert(!labQuality(c).canRecord)
  c.run!.result!.values.balanceError = 0
  c.input.params.load = 12
  assert.equal(sample(c, 'old', 'time', ''), undefined)
  c.input.params.load = 10
  c.input.wires.pop()
  assert(!labQuality(c).canRecord)
  invalidateLab(c.lab)
  assert(checkLab(c).some((e) => e.field === 'wires'))
  assert.equal(c.lab.phase, 'setup')
})

test('instrument limits, missing values, cancelled runs and no root are traceable attempts', () => {
  const c = example('dc')
  c.lab.ranges.voltage = 100
  assert(checkLab(c).length)
  c.lab.ranges.voltage = 250
  c.lab.ranges.current = 1
  assert.deepEqual(checkLab(c), [])
  labAction(c, 'start')
  assert(!labQuality(c).canRecord)
  const failed = sample(c, 'too high', 'time', '')!
  assert(!failed.valid)
  assert.match(failed.reason, /量程/)
  c.run!.result!.values.current = 0
  assert(sample(c, 'valid zero', 'time', '')!.valid)
  delete c.run!.result!.values.current
  assert(!sample(c, 'missing', 'time', '')!.valid)
  c.run!.status = 'failed'
  c.run!.error = { field: 'load', message: '无合格根' }
  delete c.run!.result
  assert.match(sample(c, 'no root', 'time', '')!.reason, /无合格根/)
  c.run!.status = 'cancelled'
  assert(!sample(c, 'stop', 'time', '')!.valid)
  assert.equal(c.lab.records.length, 5)
})

test('the transformer task rejects loaded secondary and motor-only instruments', () => {
  const c = example('transformer')
  assert(!('speed' in c.lab.ranges))
  c.input.params.secondary = 'loaded'
  c.input.wires = defaultWires(c.machine, c.input.params)
  assert(checkSetup(c).some((e) => e.field === 'secondary'))
  c.input.params.secondary = 'open'
  c.input.params.supply = 'hv'
  c.input.params.voltage = 220
  c.input.wires = defaultWires(c.machine, c.input.params)
  assert(checkSetup(c).some((e) => e.field.includes('voltage')))
  c.lab.ranges.voltage = 300
  assert.deepEqual(checkLab(c), [])
})
