import type { Analysis, Diagnostic, Input, Machine, Run, Snapshot, SteadyResult } from '../domain/types'
import { copy, diagnostics, dirty, type Case } from '../domain/case'
import { capabilities } from '../domain/catalog'
import { canonical, digest } from '../domain/identity'
import { wireNodes } from '../lab'
import { scanAngles, type FieldSequence, type ScanSpec } from '../field'

export type LabRun = Run<SteadyResult | FieldSequence>
export type Lane = 'steady' | 'field'
export function lane(kind: Analysis): Lane {
  return kind === 'scan' ? 'field' : kind
}
export const models: Record<Lane, string> = { steady: 'em-steady.rms.1', field: 'em-field.p1.1' }
export const runLabels: Record<LabRun['status'], string> = {
  queued: '排队中',
  running: '计算中',
  cancelling: '正在取消',
  cancelled: '已取消',
  failed: '失败',
  success: '已完成',
}
export const analyses: Record<Analysis, string> = {
  steady: '稳态模型',
  field: '独立静磁场',
  scan: '准静态角度扫描',
}
export const pending = (run: LabRun) => ['queued', 'running', 'cancelling'].includes(run.status)
function physical(input: Input) {
  return {
    ...input.params,
    wires: wireNodes(input.wires),
    windings: input.windings.map(({ name, note, ...w }) => w).sort((a, b) => a.id.localeCompare(b.id)),
  }
}
function comparable(s: Snapshot) {
  return {
    machineId: s.machineId,
    machineRevision: s.machineRevision,
    definitionHash: s.definitionHash,
    analysis: s.analysis,
    model: s.model,
    boundary: s.boundary,
    scan: s.scan,
    ...physical(s.input),
  }
}
export const inputHash = (snapshot: Snapshot) => digest(comparable(snapshot))
export function compare(a: Snapshot, b: Snapshot) {
  const left: Record<string, unknown> = comparable(a),
    right: Record<string, unknown> = comparable(b)
  const differences = [...new Set([...Object.keys(left), ...Object.keys(right)])]
    .filter((k) => canonical(left[k]) !== canonical(right[k]))
    .map((key) => ({ key, left: left[key], right: right[key] }))
  const confirmed = [a, b].every(
    (s) => s.definitionHash && s.model && s.machineId && s.machineRevision && s.digest === inputHash(s),
  )
  return { confirmed, match: confirmed && !differences.length, differences }
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child)
    Object.freeze(value)
  }
  return value
}

export function prepare(m: Machine, c: Case, analysis: Analysis, scan?: ScanSpec): Snapshot {
  if (dirty(c)) throw new Error('请先提交草稿，再使用已核验的工况计算。')
  const restricted = capabilities(m)[analysis === 'steady' ? 'electrical' : 'field']
  if (restricted) throw new Error(restricted)
  const errors = diagnostics(m, c)
  if (errors.length) throw new Error(errors[0].message)
  if (analysis === 'scan') {
    if (!scan) throw new Error('未给出扫描位置。')
    scanAngles(m.kind, c.committed.params, scan)
  }
  const snapshot: Snapshot = {
    machineId: m.id,
    machineRevision: m.revision,
    caseName: c.name,
    revision: c.revision,
    definitionHash: digest(m),
    model: models[lane(analysis)],
    analysis,
    boundary: analysis === 'steady' ? undefined : 'outerAz0',
    scan: analysis === 'scan' ? copy(scan) : undefined,
    input: copy(c.committed),
    digest: '',
  }
  snapshot.digest = inputHash(snapshot)
  return freeze(snapshot)
}

export function latest(history: LabRun[], c: Case, target: 'steady'): Run<SteadyResult> | undefined
export function latest(history: LabRun[], c: Case, target: 'field'): Run<FieldSequence> | undefined
export function latest(history: LabRun[], c: Case, target: Lane): LabRun | undefined {
  if (dirty(c)) return
  for (let i = history.length - 1; i >= 0; --i) {
    const run = history[i]
    if (lane(run.snapshot.analysis) !== target) continue
    if (run.snapshot.revision === c.revision && run.snapshot.model === models[target]) return run
    return
  }
}

export interface Request {
  id: string
  family: Machine['family']
  kind: Machine['kind']
  snapshot: Snapshot
}
export type ResultEvent = (
  | { type: 'progress'; stage: string; done?: number; total?: number }
  | { type: 'success'; result: SteadyResult | FieldSequence }
  | { type: 'failure'; error: Diagnostic }
) & { seq: number }

export type Execute = (request: Request, send: (event: ResultEvent) => void) => () => void
interface Task {
  request: Request
  run: LabRun
  sequence: number
  stop?: () => void
}
export function failure(reason: unknown): Diagnostic {
  if (reason && typeof reason === 'object' && 'field' in reason && 'message' in reason) {
    const { field, message, code, remedy } = reason as Diagnostic
    return { field, message, code: code ?? 'MODEL', remedy }
  }
  return {
    field: 'solver',
    code: 'UNAVAILABLE',
    message: '本地计算模块未能启动或响应。',
    remedy: '请重试或核对离线安装包。',
  }
}

/** One ledger per workbench. The history is in submission order, not
 * completion order. The only writer to a terminal run is finish(). */
export class Jobs {
  private readonly tasks = new Map<string, Task>()
  private readonly waiting: Task[] = []
  private active = 0
  private closed = false
  constructor(
    private execute: Execute,
    private concurrency = 2,
  ) {}
  submit(history: LabRun[], m: Machine, snapshot: Snapshot) {
    if (this.closed) throw new Error('会话已关闭。')
    if (
      snapshot.machineId !== m.id ||
      snapshot.machineRevision !== m.revision ||
      snapshot.definitionHash !== digest(m) ||
      snapshot.digest !== inputHash(snapshot)
    )
      throw new Error('计算快照与当前设备不匹配。')
    const id = crypto.randomUUID()
    history.push({ id, snapshot: freeze(snapshot), status: 'queued', startedAt: new Date().toISOString() })
    const run = history[history.length - 1]
    const task = { run, sequence: 0, request: { id, family: m.family, kind: m.kind, snapshot } }
    this.tasks.set(id, task)
    this.waiting.push(task)
    queueMicrotask(() => this.drain())
    return run
  }
  private drain() {
    while (!this.closed && this.active < this.concurrency && this.waiting.length > 0) {
      const task = this.waiting.shift()!
      if (task.run.status !== 'queued') continue
      task.run.status = 'running'
      this.active++
      try {
        task.stop = this.execute(task.request, (event) => this.receive(task, event))
      } catch (e) {
        this.receive(task, { seq: task.sequence + 1, type: 'failure', error: failure(e) })
      }
    }
  }
  private receive(task: Task, event: ResultEvent) {
    const { run } = task
    if (run.status !== 'running' || event.seq <= task.sequence) return
    task.sequence = event.seq
    if (event.type === 'progress') {
      if ((event.done ?? 0) < (run.progress?.done ?? 0)) return
      const { stage, done, total } = event
      run.progress = { stage, done, total }
      return
    }
    if (event.type === 'failure') {
      run.error = event.error
      this.finish(task, 'failed', true)
    } else {
      run.result = event.result
      this.finish(task, 'success', true)
    }
  }
  private finish(task: Task, status: 'cancelled' | 'failed' | 'success', wasRunning: boolean) {
    if (!pending(task.run)) return
    task.run.endedAt = new Date().toISOString()
    task.run.status = status
    task.stop = undefined
    if (wasRunning) this.active--
    queueMicrotask(() => this.drain())
  }
  cancel(id: string) {
    const task = this.tasks.get(id)
    if (!task) throw new Error('无权限取消其他会话的任务。')
    const { run } = task
    if (!pending(run) || run.status === 'cancelling') return
    const wasRunning = run.status === 'running'
    run.status = 'cancelling'
    // Setting the cancellation barrier precedes releasing the worker. Even
    // a synchronously delivered completion can no longer publish a result.
    try {
      task.stop?.()
    } finally {
      queueMicrotask(() => this.finish(task, 'cancelled', wasRunning))
    }
  }
  dispose() {
    this.closed = true
    for (const task of this.tasks.values()) this.cancel(task.run.id)
    this.tasks.clear()
    this.waiting.length = 0
  }
}
