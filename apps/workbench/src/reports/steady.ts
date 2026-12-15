import type { Desk } from '../domain/workspace'
import type { SteadyResult } from '../domain/types'
import { labTask, type Observation } from '../lab'
import { idealMeters } from '../lab/session'
import { series } from '../lab/series'
import { quantities } from '../electrical'
import { condition, context, csv, ensure, identity, number, stamp } from './shared'

/** Use the exact same partition as the plot, but preserve sampling order. */
export function recordGroups(d: Desk) {
  const t = labTask(d.machine)
  return series(d.lab.records, t.variable, t.variable, t.dependent).map((s, i) => ({
    group: i + 1,
    ids: s.points.map((p) => p.row.id),
  }))
}

const knownVectors = new Set([
  'U',
  'I',
  'UA',
  'UB',
  'UC',
  'UAB',
  'UBC',
  'UCA',
  'IAB',
  'IBC',
  'ICA',
  'IA',
  'IB',
  'IC',
  'E',
  'Id',
  'Iq',
  'RaI',
  'XdId',
  'XqIq',
  'XsI',
  'Vg',
  'I0',
  'I2',
  'R2I2',
  'X2I2',
  'R1I',
  'X1I',
  'Vm',
  'U2p',
  'I2p',
  'U2',
])
function vectors(result: SteadyResult) {
  const out: SteadyResult['vectors'] = {}
  for (const key of knownVectors) {
    const v = result.vectors[key]
    if (!v) continue
    ensure(Array.isArray(v) && v.length === 2)
    out[key] = [number(v[0]), number(v[1])]
  }
  return out
}
function reason(row: Observation, over: string[]) {
  if (row.valid) return ''
  if (row.run.status === 'cancelled') return '本次计算已取消'
  if (row.run.status === 'failed') {
    const lookup = new Map([
      ['NO_STEADY_POINT', '允许的电动支路无合格解'],
      ['RESIDUAL_FAILED', '稳态闭合残差超限'],
      ['INVALID_INPUT', '输入无效或模型不适用'],
      ['UNAVAILABLE', '求解器不可用'],
    ])
    return lookup.get(row.run.error?.code ?? '') ?? '计算失败，未产生可用读数'
  }
  return over.length ? over.join('、') + '超量程' : '读数缺失或未通过质量检查'
}
export function steadyReport(d: Desk, ids?: readonly string[]) {
  const ctx = context(d, false)
  const task = labTask(d.machine)
  const meta = quantities(d.machine.kind)
  const groupById = new Map(recordGroups(d).flatMap((g) => g.ids.map((id) => [id, g.group] as const)))
  const chosen = ids ? new Set(ids) : null
  const selected = d.lab.records.filter((row) => !chosen || chosen.has(row.id))
  ensure(
    selected.length && (!chosen || selected.length === chosen.size),
    '请选择至少一条属于此设备的历史记录。',
  )
  const seen = new Set<number>()
  const records = selected.map((row) => {
    const { run } = row
    ensure(
      row.runId === run.id &&
        row.experiment === task.id &&
        typeof row.courseVersion === 'string' &&
        /^steady-lab\.v\d+(?:\.\d+)*$/.test(row.courseVersion),
    )
    ensure(
      Number.isSafeInteger(row.sequence) && row.sequence > 0 && !seen.has(row.sequence),
      '采样序号缺失或重复。',
    )
    seen.add(row.sequence)
    ensure(typeof row.valid === 'boolean' && ['success', 'failed', 'cancelled'].includes(run.status))
    ensure(run.status === 'success' ? !!run.result : !row.valid && !run.result)
    const info = identity(d, ctx, run, false)
    const result = run.result
    const values = result
      ? Object.fromEntries(
          Object.keys(meta)
            .filter((k) => Object.hasOwn(result.values, k))
            .map((k) => [k, number(result.values[k])]),
        )
      : null
    const endpoints = result ? vectors(result) : null
    const over: string[] = []
    const ranges = Object.fromEntries(
      task.instruments.map((key) => {
        const limit = number(row.ranges[key])
        ensure(limit > 0)
        if (values && Math.abs(values[key]) > limit) over.push(meta[key].label)
        return [key, limit]
      }),
    )
    if (row.valid) {
      ensure(
        values && endpoints && over.length === 0 && task.instruments.every((k) => Number.isFinite(values[k])),
        '有效点缺少必要读数或超出量程。',
      )
      ensure(
        Math.abs(values.kvlError) < 1e-8 &&
          Math.abs(values.kclError) < 1e-8 &&
          Math.abs(values.balanceError) <= 1e-6,
        '有效点的残差不满足当前复核条件。',
      )
      if (d.machine.kind !== 'dc')
        ensure(endpoints.U && endpoints.I && values.frequency > 0, '交流测点缺少频率或复数端点。')
    }
    return {
      ...info,
      sampleId: info.runId + '-' + row.sequence,
      sequence: row.sequence,
      time: stamp(row.time),
      group: groupById.get(row.id)!,
      experiment: task.id,
      courseVersion: row.courseVersion,
      historical: info.historical || row.courseVersion !== 'steady-lab.v1',
      status: run.status,
      valid: row.valid,
      reason: reason(row, over),
      ranges,
      input: condition(ctx, run.snapshot.input, false),
      values,
      vectors: endpoints,
    }
  })
  records.sort((a, b) => a.sequence - b.sequence)
  const vectorDefinitions = Object.fromEntries(
    [...new Set(records.flatMap((r) => Object.keys(r.vectors ?? {})))].map((key) => [
      key,
      {
        unit: key.startsWith('I') ? 'A' : 'V',
        direction:
          ['I2', 'I2p'].includes(key) && d.machine.family === 'tx'
            ? '流向二次负载'
            : '按每相等效电路参考方向',
      },
    ]),
  )
  const assumption = {
    dc: '恒定刷对总压降及损耗转矩，磁通系数与励磁电流成正比。并励时主电源承担励磁支路。',
    im: '笼型转子量折算至定子侧。按转矩给定时取低转差率支路，忽略饱和与瞬变。',
    sm: '已同步电动稳态，双反应模型。q 轴沿内电势，d 轴顺时针偏转 90°。未单列铁损。',
    round: '已同步电动稳态，Xd = Xq = Xs，励磁铜损单列。未单列铁损。',
    transformer: '单相 T 形等效，H1 与 X1 同名。并联励磁参数按供电侧折算，空载反算扣除一次铜损。',
  }[d.machine.kind]
  return {
    schema: ctx.schema,
    analysis: 'steady' as const,
    machine: ctx.machine,
    assumptions: [task.assumptions, assumption, idealMeters, '虚拟稳态计算，独立静磁场未附入测点。'],
    series: {
      variable: task.variable,
      order: 'sequence ascending',
      endpoints: 'discrete observations only; duplicates retained',
    },
    inputDefinitions: ctx.inputDefinitions,
    quantities: meta,
    phasors:
      d.machine.kind === 'dc'
        ? null
        : {
            coordinates: ['real', 'imaginary'],
            reference: d.machine.family === 'tx' ? 'primary voltage' : 'phase A winding voltage',
            convention: 'RMS, cos, exp(+jωt), CCW+, inward current, inductive Q positive',
            frequency: 'values.frequency [Hz]',
            phases: d.machine.family === 'tx' ? 1 : 3,
            vectors: vectorDefinitions,
          },
    records,
  }
}
export type SteadyReport = ReturnType<typeof steadyReport>

export function steadyCSV(r: SteadyReport, notes?: ReadonlyMap<number, string>) {
  const keys = Object.keys(r.quantities).filter((key) =>
    r.records.some((row) => row.values && key in row.values),
  )
  const params = Object.keys(r.inputDefinitions).filter((k) => r.records.some((row) => k in row.input.params))
  const instruments = Object.keys(r.records[0].ranges)
  const q = (key: string) => r.quantities[key].label + ' [' + r.quantities[key].unit + ']'
  const title = [
    '采样标识',
    '序号',
    '分组',
    '采样时间',
    '实验',
    '课程版本',
    '设备',
    '设备修订',
    '工况修订',
    '运行标识',
    '求解器',
    '输入摘要',
    '运行状态',
    '质量',
    '失效原因',
    ...params.map((k) => '设定·' + r.inputDefinitions[k].label + ' [' + r.inputDefinitions[k].unit + ']'),
    ...instruments.map((k) => '量程·' + q(k)),
    ...keys.map(q),
    ...(notes ? ['备注', '备注已转义'] : []),
  ]
  return csv([
    title,
    ...r.records.map((row) => {
      const note = notes?.get(row.sequence) ?? ''
      const escape = /^[\s\u0000-\u001f]*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(note)
      return [
        row.sampleId,
        row.sequence,
        row.group,
        row.time,
        row.experiment,
        row.courseVersion,
        r.machine.id,
        r.machine.revision,
        row.revision,
        row.runId,
        row.solver,
        row.inputDigest,
        row.status,
        row.valid ? '有效' : '无效',
        row.reason,
        ...params.map((k) => row.input.params[k]),
        ...instruments.map((k) => row.ranges[k]),
        ...keys.map((key) => row.values?.[key]),
        ...(notes ? [escape ? "'" + note : note, Number(escape)] : []),
      ]
    }),
  ])
}
