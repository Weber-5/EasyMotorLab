import { z } from 'zod'
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate'
import { builtins, inspect } from '../domain/catalog'
import { digest, digestBytes, lookup, machineKey } from '../domain/identity'
import { id, inputSchema, machineSchema, parseDocument, windingSchema } from '../domain/schema'
import { project, type Workspace, type Desk } from '../domain/workspace'
import { unitOptions } from '../domain/units'
import { inputHash, lane, models, pending, type LabRun } from '../runtime/jobs'
import { invalidateLab } from '../lab'
import type { FieldResult } from '../field'

const maxBytes = 512 * 1024 ** 2
const maxManifest = 48 * 1024 ** 2
const format = 'EasyMotorLab.project'
const version = 1
const numberMap = z.record(id, z.number())
const diagnostic = z.object({
  code: z.string().optional(),
  field: z.string(),
  message: z.string(),
  remedy: z.string().optional(),
})
const snapshotSchema = z.object({
  machineId: id,
  machineRevision: id,
  caseName: z.string(),
  revision: z.number().int().positive(),
  digest: z.string(),
  model: z.string(),
  analysis: z.enum(['steady', 'field', 'scan']),
  input: inputSchema,
  definitionHash: z.string().optional(),
  boundary: z.string().optional(),
  scan: z
    .object({ startDeg: z.number(), endDeg: z.number(), stepDeg: z.number(), includeEnd: z.boolean() })
    .optional(),
})
const instant = z.string().refine((s) => Number.isFinite(Date.parse(s)))
const runSchema = z.object({
  id,
  snapshot: snapshotSchema,
  status: z.enum(['success', 'failed', 'cancelled', 'running', 'cancelling', 'queued']),
  startedAt: instant,
  endedAt: instant.optional(),
  error: diagnostic.optional(),
  result: z.unknown().optional(),
  progress: z
    .object({ stage: z.string(), done: z.number().optional(), total: z.number().optional() })
    .optional(),
})
const steadyResult = z.object({
  values: numberMap,
  vectors: z.record(id, z.tuple([z.number(), z.number()])),
  notes: z.array(z.string()),
})
const recordSchema = z.object({
  id,
  requestId: id,
  sequence: z.number().int().positive(),
  time: instant,
  experiment: id,
  courseVersion: id,
  runId: id,
  run: runSchema,
  valid: z.boolean(),
  reason: z.string(),
  note: z.string(),
  ranges: numberMap,
  quantities: z.record(id, z.object({ label: z.string(), unit: z.string(), direction: z.string() })),
  assumptions: z.array(z.string()),
  prediction: z.string(),
})
const selection = z.object({ kind: z.enum(['part', 'region', 'element', 'quantity', 'winding', 'port']), id })
const state = z.record(z.string(), z.unknown())
const caseDraft = inputSchema.extend({
  windings: z.array(windingSchema.extend({ turns: z.number() })).max(128),
})
const deskSchema = z.object({
  machine: machineSchema,
  c: z.object({
    name: z.string(),
    revision: z.number().int().positive(),
    baseRevision: z.number().int().positive(),
    draftId: z.number().int().nonnegative(),
    committed: inputSchema,
    draft: caseDraft,
  }),
  view: z.enum(['assembly', 'field', 'electrical', 'lab']),
  selection: selection.optional(),
  states: z.object({ assembly: state, field: state, electrical: state, lab: state }),
  units: z.record(id, z.string()),
  lab: z.object({
    experiment: id,
    phase: z.enum(['setup', 'checked', 'running', 'paused', 'ended']),
    prediction: z.string(),
    records: z.array(recordSchema),
    revealed: z.boolean(),
    ranges: numberMap,
    unlocked: z.array(id),
  }),
  runs: z.array(runSchema),
  reviewId: z.string().optional(),
  reviewRunId: z.string().optional(),
  returnSelection: selection.optional(),
  archivedPaths:z.record(id,state).optional(),
  reviewField:state.optional(),
})
const workspaceSchema = z.object({
  library: z.array(machineSchema).max(256),
  sessions: z.record(z.string(), deskSchema),
  digits: z.number().int().min(2).max(6),
  fallback: z.boolean(),
  active: z.string().optional(),
})
const frameSchema = z.object({
  xy: z.instanceof(Float64Array),
  tri: z.instanceof(Uint32Array),
  tags: z.instanceof(Uint32Array),
  b: z.instanceof(Float64Array),
  az: z.instanceof(Float64Array),
  areas: z.array(z.number()),
  currents: z.array(z.number()),
  residual: z.number().nonnegative().max(1e-8),
  reused: z.boolean(),
  durationMs: z.number(),
  stages: z.record(z.string(), z.number()),
  boundary: z.literal('outerAz0'),
  polar: z.boolean(),
  axisX: z.array(z.number()),
  axisY: z.array(z.number()),
  zones: z.array(
    z.object({ id, label: z.string(), material: z.string(), mu: z.number().positive(), amp: z.number() }),
  ),
  refinement: z.number().int().min(1).max(6),
  angleDeg: z.number().optional(),
  electricalDeg: z.number().optional(),
})
function validFrame(f: FieldResult) {
  if (!frameSchema.safeParse(f).success) return false
  const cells = f.tags.length
  if (
    !cells ||
    f.tri.length !== cells * 3 ||
    f.b.length !== cells * 2 ||
    f.xy.length !== 2 * f.az.length ||
    f.currents.length !== f.zones.length ||
    f.areas.length !== f.currents.length
  )
    return false
  if (!f.xy.every(Number.isFinite) || !f.az.every(Number.isFinite) || !f.b.every(Number.isFinite))
    return false
  for (let i = 0; i < cells; i++) {
    const a = 2 * f.tri[3 * i],
      b = 2 * f.tri[3 * i + 1],
      c = 2 * f.tri[3 * i + 2]
    const cross =
      (f.xy[b] - f.xy[a]) * (f.xy[c + 1] - f.xy[a + 1]) - (f.xy[b + 1] - f.xy[a + 1]) * (f.xy[c] - f.xy[a])
    if (!(cross > 0) || f.tags[i] >= f.zones.length) return false
  }
  return true
}
function validRun(r: LabRun, machine: Desk['machine']) {
  const s = r.snapshot
  if (
    machine.id !== s.machineId ||
    machine.revision !== s.machineRevision ||
    !s.model ||
    digest(machine) !== s.definitionHash ||
    inputHash(s) !== s.digest
  )
    return false
  if (r.status !== 'success') return r.result == null
  if (!r.result) return false
  if (s.analysis === 'steady') return steadyResult.safeParse(r.result).success
  return (
    'frames' in r.result &&
    Array.isArray(r.result.frames) &&
    r.result.frames.length > 0 &&
    r.result.frames.every(validFrame)
  )
}
function validateLinks(d: Desk, tainted: boolean) {
  const runs = new Map<string, LabRun>()
  const invalid = new Set<string>()
  for (const run of d.runs) {
    if (pending(run) || runs.has(run.id) || !validRun(run, d.machine)) invalid.add(run.id)
    runs.set(run.id, run)
  }
  if (invalid.size) {
    for (const run of d.runs)
      if (invalid.has(run.id)) {
        run.status = 'failed'
        run.error = { field: 'result', code: 'IO-11', message: '运行记录不完整或与保存的输入不一致。' }
        delete run.result
      }
    tainted = true
  }
  const ids = new Set<string>(),
    requests = new Set<string>()
  for (const [i, row] of d.lab.records.entries()) {
    const r = runs.get(row.runId)
    if (
      !r ||
      r.snapshot.analysis !== 'steady' ||
      row.runId !== row.run.id ||
      invalid.has(row.runId) ||
      !steadyResult.optional().safeParse(row.run.result).success ||
      digest(row.run) !== digest(r) ||
      ids.has(row.id) ||
      requests.has(row.requestId) ||
      row.sequence !== i + 1 ||
      row.experiment !== d.lab.experiment ||
      (row.valid && r.status !== 'success')
    ) {
      tainted = true
      row.run.status = 'failed'
      delete row.run.result
    }
    ids.add(row.id)
    requests.add(row.requestId)
  }
  if (tainted) {
    for (const row of d.lab.records) {
      row.valid = false
      row.reason = '档案一致性未通过，禁止用于测量。 ' + row.reason
    }
    d.readOnlyReason = '档案摘要或记录引用异常。本机历史仅供查阅。'
  }
  return !tainted
}

/** The ZIP is read only in memory. Typed arrays stay lossless, binary, and
 * deduplicated by SHA-256. No imported path is ever passed to the filesystem. */
export function encodeProject(work: Workspace): Uint8Array {
  if (work.readOnly) throw new Error('此项目是只读副本，不能覆盖原文件。')
  const blocks: Zippable = {}
  let total = 0
  const data = JSON.parse(
    JSON.stringify(work, (_key, value) => {
      if (value instanceof Float64Array || value instanceof Uint32Array) {
        const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
        const hash = digestBytes(bytes)
        const name = 'data/' + hash + '.bin'
        if (!blocks[name]) {
          total += bytes.length
          blocks[name] = [bytes, { level: 0 }]
        }
        return { $binary: hash, type: value instanceof Float64Array ? 'f64' : 'u32' }
      }
      return value
    }),
  )
  if (total > maxBytes) throw new Error('场数据超过 512 MiB，请先导出历史场或减少扫描帧。')
  if (!workspaceSchema.safeParse(data).success)
    throw new Error('项目数据不完整，未替换原文件。请检查草稿与记录。')
  const bytes = strToU8(
    JSON.stringify({
      format,
      version,
      created: new Date().toISOString(),
      catalogue: 1,
      models,
      sha256: digest(data),
      data,
    }),
  )
  if (bytes.length > maxManifest || total + bytes.length > maxBytes)
    throw new Error('项目过大，请分批导出记录。')
  const file = zipSync({ ...blocks, 'project.json': bytes }, { level: 3 })
  return file
}

export function decodeProject(bytes: Uint8Array): Workspace {
  if (bytes.byteLength > maxBytes) throw new Error('项目文件超过 512 MiB。')
  let total = 0
  const seen = new Set<string>()
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes, {
      filter: (entry) => {
        const manifest = entry.name === 'project.json'
        if (!manifest && !/^data\/[a-f0-9]{64}\.bin$/.test(entry.name)) throw new Error()
        total += entry.originalSize
        if (
          seen.has(entry.name) ||
          seen.size >= 6000 ||
          total > maxBytes ||
          (manifest && entry.originalSize > maxManifest)
        )
          throw new Error()
        seen.add(entry.name)
        return true
      },
    })
  } catch {
    throw new Error('项目文件损坏、超出容量或含未许可的附加文件。')
  }
  if (!files['project.json']) throw new Error('项目缺少清单文件。')
  const raw = parseDocument(strFromU8(files['project.json']), maxManifest)
  const envelope = z
    .object({
      format: z.literal(format),
      version: z.number().int().positive(),
      data: z.unknown(),
      sha256: z.string(),
    })
    .safeParse(raw)
  if (!envelope.success) throw new Error('无法识别此项目的关键格式。')
  const container = envelope.data
  const corrupt = digest(container.data) !== container.sha256
  const verified = new Set<string>()
  const decoded = JSON.parse(JSON.stringify(container.data), (_key, node) => {
    if (!node || typeof node !== 'object' || !Object.hasOwn(node, '$binary')) return node
    const hash = node.$binary
    const source = files['data/' + hash + '.bin']
    if (!source || !['f64', 'u32'].includes(node.type) || source.length % (node.type === 'f64' ? 8 : 4) !== 0)
      throw new Error('场数据文件缺失或长度非法。请使用完整的项目副本。')
    if (!verified.has(hash) && digestBytes(source) !== hash) throw new Error('场数据 SHA-256 校验失败。')
    verified.add(hash)
    const buffer = source.slice().buffer
    return node.type === 'f64' ? new Float64Array(buffer) : new Uint32Array(buffer)
  })
  const parsed = workspaceSchema.safeParse(decoded)
  if (!parsed.success)
    throw new Error('项目关键字段损坏或缺失。请检查 ' + parsed.error.issues[0].path.join('.'))
  const w = project(parsed.data.library)
  w.active = parsed.data.active
  w.fallback = parsed.data.fallback
  w.digits = parsed.data.digits
  if (container.version > version) {
    w.readOnly = true
    w.warnings.push('此项目来自更新的主版本，只读显示可识别内容。')
  }
  const local = builtins()
  const keys = new Set<string>()
  for (const m of w.library) {
    const key = machineKey(m)
    if (keys.has(key)) throw new Error('项目设备标识重复。')
    keys.add(key)
    if (inspect(m).errors.length) w.warnings.push(key + ' 的设备定义有缺项，请打开设备资料核对。')
  }
  for (const [key, entry] of Object.entries(parsed.data.sessions)) {
    const d = entry as Desk
    if (key !== machineKey(d.machine) || !lookup(w.library, key))
      throw new Error('项目中的设备或修订引用无效。')
    const current = lookup(local, key)
    const check = inspect(d.machine)
    d.restrictions = check.restricted
    if (check.errors.length) {
      d.readOnlyReason = '设备资产不完整，只读查看历史。'
      d.restrictions.assembly = '设备清单不完整。'
      w.warnings.push(d.readOnlyReason)
    }
    if (!validateLinks(d, corrupt || digest(lookup(w.library, key)) !== digest(d.machine))) {
      w.warnings.push(d.readOnlyReason!)
      w.readOnly = true
    }
    if (
      (current && digest(current) !== digest(d.machine)) ||
      d.runs.some((r) => models[lane(r.snapshot.analysis)] !== r.snapshot.model)
    ) {
      w.warnings.push(key + ' 保存时的模型或求解器不同。历史保留原值，新计算使用当前内核。')
    }
    if (d.reviewId && !d.lab.records.some((row) => row.id === d.reviewId)) delete d.reviewId
    if (d.reviewRunId && !d.runs.some((r) => r.id === d.reviewRunId)) delete d.reviewRunId
    for (const [field, u] of Object.entries(d.units)) {
      const spec = d.machine.fields.find((f) => f.key === field)
      if (!spec || !unitOptions(spec.unit).includes(u)) delete d.units[field]
    }
    // A stored observation is never an authorization to collect a fresh one.
    invalidateLab(d.lab)
    w.sessions[key] = d
  }
  if (w.active && !Object.hasOwn(w.sessions, w.active)) {
    w.warnings.push('上次设备引用失效，请重新选机。')
    delete w.active
  }
  if (corrupt) {
    w.readOnly = true
    w.warnings.unshift('项目清单 SHA-256 校验失败。仅供查阅，原始记录已标异常。')
  }
  return w
}
