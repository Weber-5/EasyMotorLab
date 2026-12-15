import type { Diagnostic, Input, Machine, Params, Quantity, Run, SteadyResult } from '../domain/types'
import { quantities } from '../electrical/quantities'
import { labTask, suggestedRanges } from './tasks'
import { benchNetwork, canonicalNodes, validateWires } from './wiring'

const courseVersion = 'steady-lab.v1'
export interface Observation {
  id: string
  requestId: string
  sequence: number
  time: string
  experiment: string
  courseVersion: string
  runId: string
  run: Run<SteadyResult>
  valid: boolean
  reason: string
  note: string
  ranges: Record<string, number>
  quantities: Record<string, Quantity>
  assumptions: string[]
  prediction: string
}
export interface LabState {
  phase: 'setup' | 'checked' | 'running' | 'paused' | 'ended'
  experiment: string
  records: Observation[]
  prediction: string
  revealed: boolean
  ranges: Record<string, number>
  unlocked: string[]
  checkedConfig?: string
}
export interface LabContext {
  machine: Machine
  input: Input
  lab: LabState
  /** Only the latest matching steady run for the committed revision. */
  run?: Run<SteadyResult>
  dirty: boolean
  review?: Observation
  readonly?: boolean
  issues?: Diagnostic[]
}

export function createLab(machine: Machine): LabState {
  const task = labTask(machine)
  return {
    experiment: task.id,
    phase: 'setup',
    prediction: '',
    revealed: false,
    ranges: suggestedRanges(machine, machine.defaults),
    unlocked: [task.variable],
    records: [],
  }
}

export function invalidateLab(lab: LabState) {
  lab.phase = 'setup'
  delete lab.checkedConfig
}

export function labLocked(lab: LabState, key: string) {
  return ['checked', 'running', 'paused'].includes(lab.phase) && !lab.unlocked.includes(key)
}

const ordered = (p: Params, except: string[] = []) =>
  Object.keys(p)
    .sort()
    .filter((k) => !except.includes(k))
    .map((k) => [k, p[k]])

function inputKey(input: Input, except?: string[]) {
  return [ordered(input.params, except), canonicalNodes(input.wires), input.windings]
}

function checkKey({ machine: m, lab: l, input }: LabContext) {
  return JSON.stringify([
    m.id,
    m.revision,
    l.experiment,
    l.unlocked,
    ordered(l.ranges),
    ...inputKey(input, l.unlocked),
  ])
}

export function checkSetup(ctx: LabContext): Diagnostic[] {
  const { lab, machine, input } = ctx
  const issues: Diagnostic[] = validateWires(machine, input)
  const task = labTask(machine)
  if (lab.experiment !== task.id || !machine.experiments.includes(task.id))
    issues.push({ field: 'experiment', message: '该设备不支持所选实验，请重新选机。' })
  const req = task.requirement
  if (req && input.params[req.key] !== req.value) issues.push({ field: req.key, message: req.message })
  if (
    !lab.unlocked.includes(task.variable) ||
    lab.unlocked.some((key) => key !== task.variable && !task.controls.includes(key))
  )
    issues.push({ field: 'unlocked', message: '请开放实验自变量并锁定模型参数。' })
  const defaults = suggestedRanges(machine, input.params)
  const meta = quantities(machine.kind)
  for (const key of task.instruments) {
    const range = lab.ranges[key]
    const field = 'ranges.' + key
    const label = meta[key].label
    if (!Number.isFinite(defaults[key]) || defaults[key] <= 0)
      issues.push({ field, message: label + '缺少有效的额定值依据，请核对设备资料。' })
    if (!Number.isFinite(range) || range <= 0) issues.push({ field, message: label + '量程须为正的有限值。' })
    else if (
      (task.variable === key || task.controls.includes(key)) &&
      Number.isFinite(input.params[key]) &&
      Math.abs(Number(input.params[key])) > range
    )
      issues.push({ field, message: label + '设定值超出仪表量程，请调整仪表或输入。' })
  }
  for (const issue of ctx.issues ?? []) {
    if (!issues.some((i) => i.field === issue.field && i.message === issue.message)) issues.push(issue)
  }
  if (ctx.dirty) issues.push({ field: 'draft', message: '请先提交参数及接线草稿，再检查实验。' })
  return issues
}

export function checkLab(ctx: LabContext): Diagnostic[] {
  if (ctx.review || ctx.readonly || ctx.lab.phase !== 'setup')
    return [{ field: 'phase', message: '请先返回当前实验的配置状态。' }]
  const issues = checkSetup(ctx)
  if (!issues.length) {
    ctx.lab.phase = 'checked'
    ctx.lab.checkedConfig = checkKey(ctx)
  }
  return issues
}

type Action = 'start' | 'pause' | 'resume' | 'end' | 'reset'
export function labAction(ctx: LabContext, action: Action) {
  const { lab } = ctx
  if (ctx.review || ctx.readonly) return false
  if (action === 'reset') {
    invalidateLab(lab)
    lab.prediction = ''
    lab.revealed = false
    return true
  }
  if (action === 'end' && ['checked', 'running', 'paused'].includes(lab.phase)) {
    lab.phase = 'ended'
    return true
  }
  if (action === 'pause' && lab.phase === 'running') {
    lab.phase = 'paused'
    return true
  }
  if ((action === 'start' && lab.phase === 'checked') || (action === 'resume' && lab.phase === 'paused')) {
    if (checkSetup(ctx).length || checkKey(ctx) !== lab.checkedConfig) return false
    lab.phase = 'running'
    return true
  }
  return false
}

function matches(ctx: LabContext, run: Run) {
  const s = run.snapshot
  return (
    s.analysis === 'steady' &&
    s.machineId === ctx.machine.id &&
    s.machineRevision === ctx.machine.revision &&
    !!s.digest &&
    !!s.model &&
    JSON.stringify(inputKey(s.input)) === JSON.stringify(inputKey(ctx.input))
  )
}

/** Only a terminal, matching run can be logged, even as an invalid attempt.
 * A missing or stale run is never converted to a row full of zero readings. */
export function labQuality(ctx: LabContext) {
  const { lab, run, machine } = ctx
  const issues: Diagnostic[] = []
  const wait = (message: string) => ({
    canRecord: false,
    canAttempt: false,
    issues: [{ field: 'phase', message }] as Diagnostic[],
  })
  if (ctx.review || ctx.readonly) return wait('只读回看')
  if (lab.phase !== 'running') return wait('检查并启动实验后可采点。')
  if (ctx.dirty) return wait('工况已改变，请提交草稿并重新计算。')
  if (checkKey(ctx) !== lab.checkedConfig) return wait('固定条件已改变，请重新检查。')
  if (!run || !matches(ctx, run)) return wait('请计算当前工况。')
  if (!['success', 'cancelled', 'failed'].includes(run.status)) return wait('等待当前稳态计算结束。')
  if (run.status === 'cancelled') issues.push({ field: 'run', message: '本次计算已取消。' })
  else if (run.status !== 'success' || !run.result)
    issues.push(run.error ?? { field: 'run', message: '计算失败或缺少结果。' })
  else {
    const v = run.result.values
    const meta = quantities(machine.kind)
    for (const [key, limit] of Object.entries({ kvlError: 1e-8, kclError: 1e-8, balanceError: 1e-6 })) {
      if (!Number.isFinite(v[key]) || Math.abs(v[key]) > limit)
        issues.push({ field: key, message: meta[key].label + '缺失或未通过校验。' })
    }
    for (const key of labTask(machine).instruments) {
      if (!Number.isFinite(v[key])) issues.push({ field: key, message: meta[key].label + '缺少有效读数。' })
      else if (Math.abs(v[key]) > lab.ranges[key])
        issues.push({
          field: key,
          message: meta[key].label + '超量程，满量程为 ' + lab.ranges[key] + ' ' + meta[key].unit + '。',
        })
    }
  }
  return { canRecord: issues.length === 0, canAttempt: true, issues }
}

export function sample(
  ctx: LabContext,
  requestId: string,
  time: string,
  note: string,
): Observation | undefined {
  const { lab, machine, run } = ctx
  const previous = lab.records.find((r) => r.requestId === requestId)
  if (previous) return previous
  const q = labQuality(ctx)
  if (!requestId || !time || !q.canAttempt || !run) return
  const sequence = (lab.records.at(-1)?.sequence ?? 0) + 1
  const network = benchNetwork(machine.family, run.snapshot.input.params, machine.ports)
  const row: Observation = {
    id: run.id + '-' + sequence,
    sequence,
    requestId,
    time,
    experiment: lab.experiment,
    courseVersion,
    runId: run.id,
    run,
    note,
    valid: q.canRecord,
    reason: q.issues.map((e) => e.message).join('；'),
    ranges: lab.ranges,
    quantities: quantities(machine.kind),
    prediction: lab.prediction,
    assumptions: [
      ...machine.assumptions,
      labTask(machine).assumptions,
      network.method,
      machine.family === 'tx' ? '理想仪表，忽略电流线圈压降、电压线圈分流。' : idealMeters,
    ],
  }
  // Domain values are serializable. Detach nested Vue proxies and preserve the full
  // IEEE-754 values without going through any of the presentation formatters.
  const saved = JSON.parse(JSON.stringify(row)) as Observation
  lab.records.push(saved)
  return saved
}

export const idealMeters = '理想仪表，忽略电流线圈压降、电压线圈分流。稳态计算忽略惯量。'
