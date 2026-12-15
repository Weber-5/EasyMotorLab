import type { Desk } from '../domain/workspace'
import type { Snapshot, ParamSpec, Input } from '../domain/types'
import type { LabRun } from '../runtime/jobs'
import { inputHash, models } from '../runtime/jobs'
import { digest } from '../domain/identity'
import { builtins } from '../domain/catalog'
import { fieldFields } from '../field'
import { electricalFields } from '../electrical'
import { benchNetwork } from '../lab/wiring'
import { applies } from '../domain/links'

export function ensure(
  value: unknown,
  message = '报告快照不完整或版本不能识别，请核对原记录。',
): asserts value {
  if (!value) throw new Error(message)
}
export function number(value: unknown): number {
  ensure(typeof value === 'number' && Number.isFinite(value), '读数缺失或非有限，无法无损导出。')
  return value
}
export function stamp(date: string) {
  ensure(
    typeof date === 'string' &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(date) &&
      Number.isFinite(Date.parse(date)),
    '时间戳缺失或格式错误。',
  )
  return date
}

export function context(desk: Desk, field: boolean) {
  const m = desk.machine
  const definitionHash = digest(m)
  // Only shipped definitions have public identifiers. Never trust a local
  // package's distribution flag, display names, text, paths or source URLs.
  const known = builtins().find((device) => device.kind === m.kind)
  ensure(known && known.family === m.family)
  const publicIds = definitionHash === digest(known)
  const machine = {
    id: publicIds ? known.id : 'device-' + digest(m.id).slice(0, 20),
    revision: publicIds ? known.revision : 'revision-' + digest(m.revision).slice(0, 20),
    family: known.family,
    kind: known.kind,
    definitionHash,
    origin: publicIds ? 'teaching' : 'local-anonymous',
  }
  const specs = field
    ? fieldFields(known.kind)
    : [...electricalFields(known.kind), ...fieldFields(known.kind).filter((f) => f.group === 'geometry')]
  const inputDefinitions = Object.fromEntries(
    specs.map((f) => [
      f.key,
      { label: f.label, unit: f.unit || 'enum', options: f.options?.map((o) => o.value) },
    ]),
  )
  const windings = new Set(known.windings.map((w) => w.id))
  return { schema: 'eml.report.v1', machine, inputDefinitions, specs, windings }
}
type Context = ReturnType<typeof context>

function parameters(specs: ParamSpec[], input: Input) {
  return Object.fromEntries(
    specs
      .filter((f) => applies(f.when, input.params))
      .map((f) => {
        const value = input.params[f.key]
        if (f.options) ensure(f.options.some((o) => o.value === value))
        else number(value)
        return [f.key, value]
      }),
  )
}

export function identity(d: Desk, c: Context, run: LabRun, field: boolean) {
  const s: Snapshot = run.snapshot
  ensure(
    s.machineId === d.machine.id &&
      s.machineRevision === d.machine.revision &&
      s.definitionHash === c.machine.definitionHash &&
      s.digest === inputHash(s),
    '运行与设备或输入摘要不符。请重新核对原始记录。',
  )
  ensure(
    field ? s.analysis === 'scan' || s.analysis === 'field' : s.analysis === 'steady',
    '不可混用稳态与场解。',
  )
  ensure(
    typeof s.model === 'string' &&
      (field ? /^em-field\.p1\.\d+(?:\.\d+)*$/ : /^em-steady\.rms\.\d+(?:\.\d+)*$/).test(s.model),
    '无法识别求解版本，已停止导出。',
  )
  ensure(typeof run.id === 'string' && run.id.length > 0)
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  return {
    runId: uuid.test(run.id) ? run.id : 'run-' + digest(run.id).slice(0, 24),
    revision: number(s.revision),
    inputDigest: s.digest,
    solver: s.model,
    historical: s.model !== models[field ? 'field' : 'steady'],
    startedAt: stamp(run.startedAt),
    endedAt: run.endedAt ? stamp(run.endedAt) : null,
  }
}

export function condition(c: Context, input: Input, field: boolean) {
  const params = parameters(c.specs, input)
  const network = benchNetwork(c.machine.family, params)
  const terminals = new Set(network.ports.map((p) => p.id))
  const port = (id: string) => {
    ensure(terminals.has(id), '保存的端子不属于当前设备，请核对接线。')
    return id
  }
  const windings = input.windings.map((w) => {
    ensure(c.windings.has(w.id))
    return {
      id: w.id,
      turns: number(w.turns),
      sign: number(w.sign),
      terminals: w.terminals.map(port),
      side: w.side === 'hv' || w.side === 'lv' ? w.side : undefined,
      sides: w.sides?.map((s) => ({
        slot: number(s.slot),
        layer: number(s.layer),
        sign: number(s.sign),
        coil:
          typeof s.coil === 'string' && /^[ABC]\d+$/.test(s.coil)
            ? s.coil
            : 'coil-' + digest(s.coil).slice(0, 16),
      })),
    }
  })
  return {
    params,
    windings,
    wires: field ? undefined : input.wires.map(([a, b]) => [port(a), port(b)]),
    method: field ? undefined : network.method,
  }
}

export type Cell = string | number | null | undefined
export function csv(rows: Cell[][]) {
  const encode = (v: Cell) => {
    if (v == null) return ''
    if (typeof v === 'number') return String(number(v))
    return '"' + v.replaceAll('"', '""') + '"'
  }
  return rows.map((row) => row.map(encode).join(',')).join('\r\n') + '\r\n'
}
