import { z } from 'zod'
import { strToU8, unzipSync, zipSync, type Zippable } from 'fflate'
import { builtins, inspect } from '../domain/catalog'
import { canonical, digest, digestBytes, lookup, machineKey } from '../domain/identity'
import { id, inputSchema, machineSchema, parseDocument, windingSchema } from '../domain/schema'
import { project, type Workspace, type Desk } from '../domain/workspace'
import { unitOptions } from '../domain/units'
import { inputHash, lane, models, pending, type LabRun } from '../runtime/jobs'
import { invalidateLab } from '../lab'
import { scanAngles, withAngle, type FieldResult } from '../field'
import { makeSection, meshPolicy } from '../field/section'
import { quantities } from '../electrical/quantities'
import { validObservation, validSteady } from './validation'
import { restoreViews } from './viewState'

const maxBytes = 512 * 1024 ** 2
const maxManifest = 48 * 1024 ** 2
const maxBlock = 16 * 1024 ** 2
const maxEntries = 6000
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
  ranges: numberMap.default({}),
  quantities: z
    .record(id, z.object({ label: z.string(), unit: z.string(), direction: z.string() }))
    .default({}),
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
  archivedPaths: z.record(id, state).optional(),
  reviewField: state.optional(),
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
  areas: z.array(z.number().positive()),
  currents: z.array(z.number()),
  residual: z.number().nonnegative().max(1e-8),
  reused: z.boolean(),
  durationMs: z.number().nonnegative(),
  stages: z.record(z.string(), z.number()),
  boundary: z.literal('outerAz0'),
  polar: z.boolean(),
  axisX: z.array(z.number()).min(3).max(meshPolicy.maxAxis),
  axisY: z.array(z.number()).min(3).max(meshPolicy.maxAxis),
  zones: z
    .array(
      z.object({
        id,
        label: z.string(),
        material: z.enum(['steel', 'air', 'copper', 'shaft', 'gap', 'insulator']),
        mu: z.number().positive(),
        amp: z.number(),
        slot: z.number().int().positive().optional(),
        direction: z.union([z.literal(-1), z.literal(1)]).optional(),
        winding: id.optional(),
      }),
    )
    .max(4096),
  refinement: z.number().int().min(1).max(6),
  angleDeg: z.number().optional(),
  electricalDeg: z.number().optional(),
})
function validFrame(f: FieldResult, d: Desk, s: LabRun['snapshot'], angle: number | undefined) {
  if (!frameSchema.safeParse(f).success) return false
  const cells = f.tags.length
  const nx = f.axisX.length - 1,
    ny = f.axisY.length - 1
  const ordered = (axis: number[]) => axis.every((v, i) => i === 0 || v > axis[i - 1])
  if (
    !cells ||
    nx * ny > meshPolicy.maxCells ||
    !ordered(f.axisX) ||
    !ordered(f.axisY) ||
    f.polar !== (d.machine.kind !== 'transformer') ||
    (f.polar && (f.axisX[0] !== 0 || f.axisX[nx] !== 360 || f.axisY[0] !== 0)) ||
    cells !== (f.polar ? nx * (2 * ny - 1) : 2 * nx * ny) ||
    f.az.length !== (f.polar ? nx * ny + 1 : (nx + 1) * (ny + 1)) ||
    f.boundary !== s.boundary ||
    f.refinement !== s.input.params.refinement ||
    f.angleDeg !== angle ||
    f.tri.length !== cells * 3 ||
    f.b.length !== cells * 2 ||
    f.xy.length !== 2 * f.az.length ||
    f.currents.length !== f.zones.length ||
    f.areas.length !== f.currents.length
  )
    return false
  if (s.model === models.field) {
    const input = angle === undefined ? s.input : withAngle(s.input, angle)
    const expected = makeSection(d.machine.kind, input).zones
    if (
      expected.length !== f.zones.length ||
      !expected.every((z, i) => {
        const saved = f.zones[i]
        return (
          z.id === saved.id &&
          z.material === saved.material &&
          z.mu === saved.mu &&
          z.winding === saved.winding &&
          z.slot === saved.slot &&
          z.direction === saved.direction &&
          z.amp === saved.amp &&
          Math.abs(z.amp - f.currents[i]) <= 1e-9 * Math.max(1, Math.abs(z.amp))
        )
      })
    )
      return false
  }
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
function validRun(r: LabRun, d: Desk, hash: string) {
  const machine = d.machine
  const s = r.snapshot
  if (
    machine.id !== s.machineId ||
    machine.revision !== s.machineRevision ||
    !(s.analysis === 'steady' ? /^em-steady\.rms\.\d+(?:\.\d+)*$/ : /^em-field\.p1\.\d+(?:\.\d+)*$/).test(
      s.model,
    ) ||
    hash !== s.definitionHash ||
    s.revision > d.c.revision ||
    (s.revision === d.c.revision && inputHash({ ...s, input: d.c.committed }) !== s.digest) ||
    inputHash(s) !== s.digest
  )
    return false
  if (r.status !== 'success') return r.result == null
  if (!r.result) return false
  if (s.analysis === 'steady') {
    const parsed = steadyResult.safeParse(r.result)
    return parsed.success && validSteady(machine, s, parsed.data)
  }
  if (
    typeof r.result !== 'object' ||
    !('frames' in r.result) ||
    !Array.isArray(r.result.frames) ||
    canonical(r.result.scan) !== canonical(s.scan) ||
    (s.analysis === 'scan') !== !!s.scan
  )
    return false
  try {
    const angles = s.scan
      ? scanAngles(machine.kind, s.input.params, s.scan)
      : [machine.kind === 'transformer' ? undefined : Number(s.input.params.angleDeg)]
    return (
      angles.length === r.result.frames.length &&
      r.result.frames.every((frame, i) => validFrame(frame, d, s, angles[i]))
    )
  } catch {
    return false
  }
}
function validateLinks(d: Desk, tainted: boolean, projectRunIds: Set<string>) {
  const hash = digest(d.machine)
  const runs = new Map<string, LabRun>()
  const invalid = new Set<string>()
  for (const run of d.runs) {
    if (pending(run) || projectRunIds.has(run.id) || !validRun(run, d, hash)) invalid.add(run.id)
    projectRunIds.add(run.id)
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
  const meta = quantities(d.machine.kind)
  for (const [i, row] of d.lab.records.entries()) {
    if (Object.keys(meta).some((k) => !Object.hasOwn(row.quantities, k))) {
      tainted = true
      row.quantities = { ...meta, ...row.quantities }
    }
    const r = runs.get(row.runId)
    if (
      !r ||
      r.snapshot.analysis !== 'steady' ||
      row.runId !== row.run.id ||
      row.id !== row.runId + '-' + row.sequence ||
      invalid.has(row.runId) ||
      !steadyResult.optional().safeParse(row.run.result).success ||
      digest(row.run) !== digest(r) ||
      ids.has(row.id) ||
      requests.has(row.requestId) ||
      row.sequence !== i + 1 ||
      row.experiment !== d.lab.experiment ||
      !validObservation(d.machine, row)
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
  // Parse a detached copy of the bookkeeping. z.unknown() retains the
  // underlying read-only result buffers, avoiding a clone of every mesh.
  const checked = workspaceSchema.safeParse(work)
  if (!checked.success) throw new Error('项目数据不完整，未替换原文件。请检查草稿与记录。')
  const { library, sessions, active } = checked.data
  const projectRunIds = new Set<string>()
  if (
    (active && !Object.hasOwn(sessions, active)) ||
    new Set(library.map(machineKey)).size !== library.length
  )
    throw new Error('设备清单或当前项目引用错误，未替换原文件。')
  for (const [key, entry] of Object.entries(sessions)) {
    const machine = lookup(library, key)
    if (
      !machine ||
      key !== machineKey(entry.machine) ||
      digest(machine) !== digest(entry.machine) ||
      !validateLinks(entry as Desk, false, projectRunIds)
    )
      throw new Error('运行、设备或测点质量校验未通过，未替换原文件。请核对 ' + key + ' 的记录及量程。')
  }
  const blocks: Zippable = {}
  let entries = 1
  let total = 0
  const data = JSON.parse(
    JSON.stringify(work, (_key, value) => {
      if (value instanceof Float64Array || value instanceof Uint32Array) {
        const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
        const hash = digestBytes(bytes)
        const name = 'data/' + hash + '.bin'
        if (!blocks[name]) {
          if (++entries > maxEntries || bytes.length > maxBlock) throw new Error('场数据分块过多或过大。')
          total += bytes.length
          blocks[name] = [bytes, { level: 0 }]
        }
        return { $binary: hash, type: value instanceof Float64Array ? 'f64' : 'u32' }
      }
      return value
    }),
  )
  if (total > maxBytes) throw new Error('场数据超过 512 MiB，请先导出历史场或减少扫描帧。')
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
  if (file.length > maxBytes) throw new Error('项目文件超过 512 MiB。')
  return file
}

/** Restore immutable frame buffers once per block. Content pointers are valid
 * only for the five typed arrays of a stored field, never for user metadata. */
function restoreBlocks(data: unknown, files: Record<string, Uint8Array>) {
  const cache = new Map<string, Float64Array | Uint32Array>()
  const fields: Record<string, string> = { xy: 'f64', az: 'f64', b: 'f64', tri: 'u32', tags: 'u32' }
  const path: string[] = []
  function visit(node: unknown): unknown {
    if (!node || typeof node !== 'object') return node
    if (Object.hasOwn(node, '$binary')) {
      const { $binary: hash, type } = node as Record<string, unknown>
      if (
        path.length !== 8 ||
        path[0] !== 'sessions' ||
        path[2] !== 'runs' ||
        path[4] !== 'result' ||
        path[5] !== 'frames' ||
        !Object.hasOwn(fields, path[7]) ||
        type !== fields[path[7]] ||
        typeof hash !== 'string' ||
        !/^[a-f0-9]{64}$/.test(hash) ||
        Object.keys(node).length !== 2
      )
        throw new Error('项目含有无效的二进制场数据引用。')
      const previous = cache.get(hash)
      if (previous) {
        if ((type === 'f64') !== previous instanceof Float64Array) throw new Error('场数据类型冲突。')
        return previous
      }
      const source = files['data/' + hash + '.bin']
      if (!source || source.length % (type === 'f64' ? 8 : 4) !== 0)
        throw new Error('场数据文件缺失或长度非法。请使用完整的项目副本。')
      if (digestBytes(source) !== hash) throw new Error('场数据 SHA-256 校验失败。')
      const buffer =
        source.byteOffset === 0 && source.length === source.buffer.byteLength
          ? source.buffer
          : source.slice().buffer
      const view = type === 'f64' ? new Float64Array(buffer) : new Uint32Array(buffer)
      cache.set(hash, view)
      return view
    }
    const object = node as Record<string, unknown>
    for (const key of Object.keys(object)) {
      path.push(key)
      object[key] = visit(object[key])
      path.pop()
    }
    return node
  }
  visit(data)
  if (cache.size + 1 !== Object.keys(files).length) throw new Error('项目包含未被引用的场数据文件。')
}

export function decodeProject(bytes: Uint8Array): Workspace {
  if (bytes.byteLength > maxBytes) throw new Error('项目文件超过 512 MiB。')
  let total = 0
  const seen = new Map<string, number>()
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bytes, {
      filter: (entry) => {
        const manifest = entry.name === 'project.json'
        if (!manifest && !/^data\/[a-f0-9]{64}\.bin$/.test(entry.name)) throw new Error()
        total += entry.originalSize
        if (
          seen.has(entry.name) ||
          seen.size >= maxEntries ||
          !Number.isSafeInteger(entry.originalSize) ||
          entry.originalSize <= 0 ||
          !Number.isSafeInteger(entry.size) ||
          entry.size <= 0 ||
          (entry.compression === 0 && entry.originalSize !== entry.size) ||
          total > maxBytes ||
          entry.originalSize > (manifest ? maxManifest : maxBlock)
        )
          throw new Error()
        seen.set(entry.name, entry.originalSize)
        return true
      },
    })
    for (const [name, length] of seen) if (files[name]?.byteLength !== length) throw new Error()
  } catch {
    throw new Error('项目文件损坏、超出容量或含未许可的附加文件。')
  }
  if (!files['project.json']) throw new Error('项目缺少清单文件。')
  const raw = parseDocument(
    new TextDecoder('utf-8', { fatal: true }).decode(files['project.json']),
    maxManifest,
  )
  const envelope = z
    .object({
      format: z.literal(format),
      version: z.number().int().positive(),
      data: z.record(z.string(), z.unknown()),
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .safeParse(raw)
  if (!envelope.success) throw new Error('无法识别此项目的关键格式。')
  const container = envelope.data
  const corrupt = digest(container.data) !== container.sha256
  restoreBlocks(container.data, files)
  let parsed = workspaceSchema.safeParse(container.data)
  if (!parsed.success && container.version > version) {
    // For a future format, ignore only additive keys. Missing or incompatible
    // required fields remain errors. The projected data cannot be saved.
    for (const issue of parsed.error.issues) {
      if (issue.code !== 'unrecognized_keys') continue
      let target: Record<string, unknown> = container.data
      for (const key of issue.path) target = target[String(key)] as Record<string, unknown>
      for (const key of issue.keys) delete target[key]
    }
    parsed = workspaceSchema.safeParse(container.data)
  }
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
  const projectRunIds = new Set<string>()
  for (const m of w.library) {
    const key = machineKey(m)
    if (keys.has(key)) throw new Error('项目设备标识重复。')
    keys.add(key)
    if (inspect(m).errors.length) w.warnings.push(key + ' 的设备定义有缺项，请打开设备资料核对。')
  }
  for (const [key, entry] of Object.entries(parsed.data.sessions)) {
    const d = entry as Desk
    if (key !== machineKey(d.machine)) throw new Error('项目中的设备或修订引用无效。')
    if (!lookup(w.library, key)) {
      w.library.push(d.machine)
      w.readOnly = true
      w.warnings.push(key + ' 在设备目录中缺失，仅按保存的设备快照只读展示。')
    }
    const current = lookup(local, key)
    const check = inspect(d.machine)
    d.restrictions = check.restricted
    if (check.errors.length) {
      d.readOnlyReason = '设备资产不完整，只读查看历史。'
      d.restrictions.assembly = '设备清单不完整。'
      w.warnings.push(d.readOnlyReason)
    }
    if (!validateLinks(d, corrupt || digest(lookup(w.library, key)) !== digest(d.machine), projectRunIds)) {
      w.warnings.push(d.readOnlyReason!)
      w.readOnly = true
    }
    if (
      (current && digest(current) !== digest(d.machine)) ||
      d.runs.some((r) => models[lane(r.snapshot.analysis)] !== r.snapshot.model)
    ) {
      w.warnings.push(key + ' 保存时的模型或求解器不同。历史保留原值，新计算使用当前内核。')
    }
    if (restoreViews(d)) w.warnings.push(key + ' 的视图或采样位置无效，已恢复安全的默认显示。')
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
