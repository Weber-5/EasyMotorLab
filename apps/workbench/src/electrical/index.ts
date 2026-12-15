import type { Diagnostic, Input, Params, ParamSpec, SectionKind } from '../domain/types'
export { quantities } from './quantities'

const ids = {
  dc: ['ra', 'brush', 'emf', 'rf', 'lf'],
  im: ['r1', 'x1', 'rfe', 'xm', 'r2', 'x2', 'rcvt'],
  sm: ['ra', 'xd', 'xq', 'emf', 'rf', 'lf'],
  round: ['ra', 'xs', 'emf', 'rf', 'lf'],
  transformer: ['rHv', 'xHv', 'rLv', 'xLv', 'rfe', 'xm'],
}
export const elements = (kind: SectionKind) => [...ids[kind]]

type Setting = ParamSpec & { initial: number | string }
function settings(kind: SectionKind): Setting[] {
  const items: Setting[] = []
  function add(key: string, label: string, initial: number, unit: string, options: Partial<ParamSpec> = {}) {
    items.push({ key, label, initial, unit, group: 'operation', min: 0, ...options })
  }
  function model(key: string, label: string, initial: number, unit = 'Ω', options: Partial<ParamSpec> = {}) {
    add(key, label, initial, unit, { group: 'model', ...options })
  }
  function choose(
    key: string,
    label: string,
    choices: Record<string, string>,
    options: Partial<ParamSpec> = {},
  ) {
    items.push({
      key,
      label,
      unit: '',
      initial: Object.keys(choices)[0],
      group: 'operation',
      options: Object.entries(choices).map(([value, label]) => ({ value, label })),
      ...options,
    })
  }
  if (kind === 'dc') {
    choose('excitation', '励磁方式', { separate: '他励 · 独立电源', shunt: '并励 · 共用电源' })
    add('voltage', '电枢电压', 220, 'V')
    add('fieldVoltage', '励磁电压', 220, 'V', { when: { excitation: 'separate' } })
    choose('given', '给定量', { load: '轴负载', speed: '转速', current: '电枢电流' })
    add('load', '轴负载', 10, 'N·m', { when: { given: 'load' } })
    add('speed', '转速', 1500, 'r/min', { when: { given: 'speed' } })
    add('current', '电枢电流', 10, 'A', { when: { given: 'current' } })
    model('ra', '电枢电阻 Ra', 1)
    model('brush', '刷对总压降', 2, 'V')
    model('rf', '励磁电阻 Rf', 220)
    model('kFlux', '线性磁通系数', 1.32, 'V·s/A', { note: '乘以励磁电流得到每单位机械角速度的反电动势。' })
    model('lossTorque', '恒定损耗转矩', 0.5, 'N·m')
    return items
  }
  const tx = kind === 'transformer'
  if (tx) choose('supply', '供电侧', { hv: '高压侧 H1/H2', lv: '低压侧 X1/X2' })
  else {
    choose('connection', '定子接法', { Y: '星形 Y', D: '三角形 Δ' })
    choose('sequence', '相序', { ABC: '正序 ABC', ACB: '逆序 ACB' })
  }
  add('voltage', tx ? '试验侧电压' : '线电压', tx ? 220 : 380, 'V')
  add('frequency', '电源频率', 50, 'Hz')
  if (tx) {
    choose('secondary', '二次侧', { open: '开路', loaded: '接入负载' })
    add('loadR', '实际负载电阻', 20, 'Ω', { when: { secondary: 'loaded' } })
    add('loadX', '实际负载电抗', 8, 'Ω', {
      min: undefined,
      when: { secondary: 'loaded' },
      note: '感性取正，容性取负。',
    })
    model('rHv', '高压绕组电阻', 0.9)
    model('xHv', '高压漏抗', 1.2)
    model('rLv', '低压绕组电阻', 0.2)
    model('xLv', '低压漏抗', 0.25)
    choose(
      'magSide',
      '并联参数基准',
      { hv: '折至高压侧', lv: '折至低压侧' },
      { group: 'model', note: '改变基准时，请同步换算铁损电阻与励磁电抗。' },
    )
    model('rfe', '并联铁损电阻', 2200)
    model('xm', '并联励磁电抗', 660)
  } else if (kind === 'im') {
    choose('given', '工况', { load: '按轴负载求解', speed: '给定转速', idle: '空载校核', locked: '堵转校核' })
    add('load', '轴负载', 10, 'N·m', { when: { given: 'load' } })
    add('speed', '转速', 1425, 'r/min', { when: { given: 'speed' } })
    model('r1', '定子电阻 R₁', 1.8)
    model('x1', '定子漏抗 X₁', 3.2)
    model('r2', '转子折算电阻 R₂′', 2.35)
    model('x2', '转子折算漏抗 X₂′', 3.2)
    model('rfe', '并联铁损电阻', 1200)
    model('xm', '并联励磁电抗', 82)
    model('lossTorque', '恒定损耗转矩', 0.6, 'N·m')
  } else {
    add('field', '励磁电流', 1.2, 'A', { step: 0.05 })
    add('load', '轴负载', 10, 'N·m')
    model('ra', '定子电阻 Ra', 1.4)
    if (kind === 'round') model('xs', '同步电抗 Xs', 18)
    else {
      model('xd', '直轴电抗 Xd', 32)
      model('xq', '交轴电抗 Xq', 18)
    }
    model('ke', '内电势系数', 180, 'V/A')
    model('rf', '励磁电阻 Rf', 60)
    model('rotLoss', '旋转损耗', 90, 'W')
  }
  model('baseFrequency', '基准频率', 50, 'Hz', { note: '绕组感抗及同步机内电势系数按此频率给定。' })
  return items
}

export function electricalDefaults(kind: SectionKind): Params {
  return Object.fromEntries(settings(kind).map((f) => [f.key, f.initial]))
}
export function electricalFields(kind: SectionKind): ParamSpec[] {
  return settings(kind).map(({ initial, ...spec }) => spec)
}

const positive = new Set([
  'voltage',
  'frequency',
  'baseFrequency',
  'field',
  'fieldVoltage',
  'rf',
  'kFlux',
  'ke',
  'rfe',
  'xm',
  'r2',
  'xs',
  'xd',
  'xq',
])
export function validateElectrical(kind: SectionKind, input: Input): Diagnostic[] {
  const p = input.params
  const issues: Diagnostic[] = []
  function report(field: string, message: string) {
    issues.push({ field, message, code: 'INVALID_INPUT' })
  }
  for (const f of electricalFields(kind)) {
    if (
      f.when &&
      !Object.entries(f.when).every(([key, allowed]) =>
        typeof allowed === 'string' ? p[key] === allowed : allowed.includes(String(p[key])),
      )
    )
      continue
    const x = p[f.key]
    if (f.options) {
      if (!f.options.some((option) => option.value === x && !option.disabled))
        report(f.key, '请选择适用的' + f.label + '。')
    } else if (typeof x !== 'number' || !Number.isFinite(x)) report(f.key, f.label + '须为有效数字。')
    else if (x === 0 && (positive.has(f.key) || (kind === 'dc' && f.key === 'ra')))
      report(f.key, f.label + '须大于零。')
    else if (f.min != null && x < f.min) report(f.key, f.label + '不能为负。')
  }
  if (kind === 'dc' && Number(p.brush) >= Number(p.voltage)) report('brush', '刷对压降须小于端电压。')
  if (kind === 'sm' && Number(p.xq) > Number(p.xd)) report('xq', '凸极电机要求 Xd ≥ Xq。')
  if (kind === 'im' && p.given === 'speed' && Number(p.speed) > (120 * Number(p.frequency)) / Number(p.poles))
    report('speed', '转速高于同步速，超出当前电动模型。')
  if (kind === 'transformer') {
    for (const side of ['hv', 'lv']) {
      const w = input.windings.filter((w) => w.side === side)
      const terminals = side === 'hv' ? ['H1', 'H2'] : ['X1', 'X2']
      const expected = w[0]?.sign === -1 ? [...terminals].reverse() : terminals
      if (
        w.length !== 1 ||
        ![1, -1].includes(w[0].sign) ||
        w[0].terminals.length !== 2 ||
        !expected.every((id, i) => id === w[0].terminals[i]) ||
        !Number.isSafeInteger(w[0].turns) ||
        w[0].turns <= 0
      )
        report('windings', '请核对 ' + terminals.join('、') + ' 的正整数匝数及同名端方向。')
    }
    if (p.secondary === 'loaded' && p.loadR === 0 && p.loadX === 0)
      report('loadR', '有载实验要求非零负载阻抗。')
  }
  return issues
}
