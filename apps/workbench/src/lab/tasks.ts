import type { Family, Machine, Params, SectionKind } from '../domain/types'

/** Course examples only. Runtime instruments use the selected machine's ratings. */
const teaching: Record<SectionKind, Record<string, number>> = {
  dc: { voltage: 220, current: 12, power: 2000, speed: 1500, load: 12.7, field: 1, fieldVoltage: 220 },
  im: { voltage: 380, current: 6, frequency: 50, power: 2200, speed: 1430, load: 14.7 },
  sm: {
    voltage: 380,
    current: 5,
    frequency: 50,
    power: 2000,
    speed: 1500,
    load: 12.7,
    field: 1.2,
    fieldVoltage: 72,
  },
  round: {
    voltage: 380,
    current: 10,
    frequency: 50,
    power: 4000,
    speed: 3000,
    load: 12.7,
    field: 1.2,
    fieldVoltage: 72,
  },
  transformer: {
    voltage: 220,
    current: 1000 / 220,
    frequency: 50,
    power: 1000,
    lvVoltage: 110,
    lvCurrent: 1000 / 110,
  },
}
export const teachingRatings = (kind: SectionKind) => ({ ...teaching[kind] })

interface Task {
  id: string
  name: string
  variable: string
  dependent: string
  /** Other operating inputs a teacher can open between runs. */
  controls: string[]
  instruments: string[]
  display: string[]
  question: string
  explanation: string
  assumptions: string
  requirement?: { key: string; value: string; message: string }
}

const rotating = ['voltage', 'speed', 'load', 'power']
const tasks: Record<Family, Task> = {
  dc: {
    id: 'dc.work',
    name: '直流机工作特性',
    variable: 'load',
    dependent: 'speed',
    controls: ['voltage', 'fieldVoltage'],
    instruments: ['current', 'field', ...rotating],
    display: ['speed', 'load', 'current', 'field'],
    question: '电枢电压和励磁不变，轴负载增大时，电枢电流与转速如何变化？',
    explanation: '负载增加，所需电磁转矩上升。恒磁通下电枢电流增大，电阻压降增加，反电动势与转速下降。',
    assumptions: '稳态电动支路。电枢输入与励磁支路分列。轴功率等于轴转矩乘机械角速度。',
    requirement: { key: 'given', value: 'load', message: '工作特性须给定轴负载，请选择按负载求解。' },
  },
  im: {
    id: 'im.load',
    name: '异步机负载特性',
    variable: 'load',
    dependent: 'slip',
    controls: ['voltage', 'frequency'],
    instruments: ['lineCurrent', ...rotating],
    display: ['speed', 'load', 'lineCurrent', 'slip'],
    question: '固定电源增加负载时，转子转速、转差率与电流频率如何变化？',
    explanation:
      '在正常低转差率支路，负载增加使转速下降，转差率上升。转子电流频率等于电源频率乘转差率绝对值。',
    assumptions: '笼型机低转差率稳态。空载、堵转校核应在电路页另设工况，不拼入负载特性。',
    requirement: { key: 'given', value: 'load', message: '请切换为按负载求解。空载与堵转为独立校核工况。' },
  },
  sm: {
    id: 'sm.v',
    name: '同步机 V 形曲线',
    variable: 'field',
    dependent: 'lineCurrent',
    controls: ['voltage', 'frequency', 'load'],
    instruments: ['lineCurrent', 'field', ...rotating],
    display: ['speed', 'load', 'lineCurrent', 'pf'],
    question: '保持轴负载和供电不变，励磁增大时，定子电流和无功功率如何变化？',
    explanation:
      '从欠励到过励，定子电流通常先减小再增大。无功从吸收转向送出，同步转速由频率和极对数决定。离散电流最小点未必恰好对应单位功率因数。',
    assumptions: '已同步的稳态电动支路。无解表示搜索区间内无合格根，不能据此推断失步瞬态。',
  },
  tx: {
    id: 'tx.open',
    name: '变压器空载特性',
    variable: 'voltage',
    dependent: 'current',
    controls: ['frequency'],
    instruments: ['voltage', 'current', 'power'],
    display: ['voltage', 'current', 'power', 'pf'],
    question: '保持另一侧开路，试验侧电压升高时，空载电流与输入功率如何变化？',
    explanation:
      '在线性励磁支路、频率不变时，空载电流随电压近似成比例，输入功率近似按电压的平方增加。励磁参数折算至试验侧。',
    assumptions: '单相有效值，功率表取试验侧总有功。高、低压端子的实体身份不随供电方向改变。',
    requirement: { key: 'secondary', value: 'open', message: '空载试验要求非供电侧开路，请断开二次负载。' },
  },
}

export function experimentIds(kind: SectionKind) {
  const family = kind === 'transformer' ? 'tx' : kind === 'round' ? 'sm' : kind
  return [tasks[family].id]
}
export const labTask = (machine: Machine) => tasks[machine.family]

export function ratingsFor(machine: Machine, params: Params) {
  const r = machine.ratings
  const lv = machine.family === 'tx' && params.supply === 'lv'
  return {
    ...r,
    voltage: lv ? r.lvVoltage : r.voltage,
    current: lv ? r.lvCurrent : r.current,
    lineCurrent: r.current,
  }
}

/** Course meter ranges: twice nominal for current/power/torque, 1.5x otherwise. */
export function suggestedRanges(machine: Machine, params: Params) {
  const ratings: Record<string, number> = ratingsFor(machine, params)
  const ranges: Record<string, number> = {}
  for (const key of labTask(machine).instruments) {
    const factor = ['voltage', 'speed'].includes(key) ? 1.5 : 2
    ranges[key] = Math.ceil(ratings[key] * factor * 10) / 10
  }
  return ranges
}
