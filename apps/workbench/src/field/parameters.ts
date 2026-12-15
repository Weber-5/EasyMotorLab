import type { Diagnostic, Input, ParamSpec, Params, SectionKind } from '../domain/types'
import { defaultGeometry, phaseBelt, type Geometry } from './geometry'

const dimensions: Record<string, string> = {
  shaftR: '转轴半径',
  rotorR: '转子外半径',
  boreR: '定子内半径',
  outerR: '定子外半径',
  stack: '叠厚',
  poles: '磁极数',
  slots: '电枢槽数',
  slotHalf: '电枢槽半角',
  slotEndR: '电枢槽底半径',
  neckHalf: '极身半角',
  shoeHalf: '极靴半角',
  coilHalf: '励磁外半角',
  yokeR: '磁轭与极身交界半径',
  stemR: '极身与极靴交界半径',
  coilInnerR: '励磁内半径',
  coilOuterR: '励磁外半径',
  rotorSlots: '转子槽数',
  rotorSlotR: '转子槽底半径',
  rotorSlotHalf: '转子槽半角',
  centerWidth: '中柱宽',
  returnWidth: '回磁柱宽',
  yokeHeight: '铁轭高',
  windowWidth: '单窗宽',
  windowHeight: '窗口高',
  lvWidth: '低压绕组宽',
  hvWidth: '高压绕组宽',
  insulation: '层间绝缘厚',
  coreGap: '柱至线圈间距',
  coilHeight: '线圈高',
}

export function fieldDefaults(kind: SectionKind): Params {
  const common = { muIron: 1000, muAir: 1, refinement: 2, wireArea: 0.35, fillLimit: 0.75 }
  if (kind === 'transformer') return { ...common, sourceHV: 0.3, sourceLV: 0 }
  const rotor = { ...common, muShaft: 100, angleDeg: 0, electricalZeroDeg: 0 }
  if (kind === 'dc') return { ...rotor, sourceField: 1, sourceArmature: 0 }
  if (kind === 'im')
    return { ...rotor, sourceA: 3, sourceB: -1.5, sourceC: -1.5, sourceCage: 8, cagePhaseDeg: 0 }
  return { ...rotor, sourceA: 0, sourceB: 0, sourceC: 0, sourceField: 1.2 }
}

const properties: ParamSpec[] = [
  ...Object.entries({
    sourceField: '独立励磁电流',
    sourceArmature: '静磁电枢电流',
    sourceA: 'A 相瞬时电流',
    sourceB: 'B 相瞬时电流',
    sourceC: 'C 相瞬时电流',
    sourceHV: '高压侧瞬时电流',
    sourceLV: '低压侧瞬时电流',
    sourceCage: '给定导条电流峰值',
  }).map(([key, label]) => ({
    key,
    label,
    unit: 'A',
    min: -10000,
    max: 10000,
    step: 0.1,
    group: 'source' as const,
    ...(key === 'sourceArmature'
      ? { min: 0, max: 0, readonly: true, note: '独立励磁场，未提供刷下换向电流分布。' }
      : {}),
    ...(key === 'sourceCage' ? { min: 0, note: '按转子坐标正弦分布的给定电流，未建模感应。' } : {}),
  })),
  ...Object.entries({
    angleDeg: '转子机械角',
    electricalZeroDeg: '电角零点偏置',
    cagePhaseDeg: '导条电流初相',
  }).map(([key, label]) => ({
    key,
    label,
    unit: '°',
    min: -360,
    max: 360,
    step: 1,
    group: 'source' as const,
  })),
  ...Object.entries({ muIron: '铁芯相对磁导率', muShaft: '转轴相对磁导率', muAir: '非磁区相对磁导率' }).map(
    ([key, label]) => ({
      key,
      label,
      unit: '1',
      min: 0.01,
      max: 100000,
      group: 'material' as const,
    }),
  ),
  {
    key: 'wireArea',
    label: '单匝导线截面',
    unit: 'mm²',
    group: 'geometry',
    min: 0.001,
    max: 1000,
    step: 0.01,
    note: '以各线圈共用的单匝金属面积检查槽满率，导条除外。',
  },
  { key: 'fillLimit', label: '允许槽满率上限', unit: '1', group: 'geometry', min: 0.01, max: 1, step: 0.01 },
  {
    key: 'refinement',
    label: '网格加密倍数',
    unit: '×',
    group: 'mesh',
    integer: true,
    min: 1,
    max: 6,
    step: 1,
    note: '1、2 用于快速查看。加密可减少离散误差，实际误差需按路径校核。',
  },
]

export function fieldFields(kind: SectionKind): ParamSpec[] {
  const defaults = fieldDefaults(kind)
  const dimensionsForKind = Object.keys(defaultGeometry(kind)).map((key) => {
    const integer = ['slots', 'rotorSlots', 'poles'].includes(key)
    const angle = key.endsWith('Half')
    return {
      key,
      label: dimensions[key],
      unit: integer ? '个' : angle ? '°' : 'mm',
      group: 'geometry' as const,
      min: integer ? 2 : 0.001,
      max: integer ? 360 : angle ? 90 : 10000,
      integer,
      step: integer ? 1 : 0.1,
    }
  })
  return [...properties.filter((p) => p.key in defaults).map((p) => ({ ...p })), ...dimensionsForKind]
}

export function fieldRegions(kind: SectionKind): string[] {
  if (kind === 'transformer')
    return ['air', 'core.center', 'core.return', 'core.yoke', 'winding.lv', 'winding.hv', 'insulation.main']
  return [
    'rotor.shaft',
    'rotor.core',
    'gap',
    'stator.core',
    ...(kind === 'sm' || kind === 'dc' ? ['air'] : []),
    ...(kind === 'dc'
      ? ['rotor.armature', 'stator.field']
      : ['stator.armature', kind === 'im' ? 'rotor.cage' : 'rotor.field']),
  ]
}

export function validateField(kind: SectionKind, input: Input): Diagnostic[] {
  const problems: Diagnostic[] = []
  const p = input.params as Geometry
  function issue(field: string, message: string, remedy = '检查截面尺寸和绕组表，修正后重新提交。') {
    problems.push({ field, message, remedy, code: 'FIELD_INPUT' })
  }
  for (const { key, label, unit, min, max, integer } of fieldFields(kind)) {
    const v = p[key]
    if (!Number.isFinite(v) || v < min! || v > max! || (integer && !Number.isInteger(v)))
      issue(
        key,
        label + ' 未提供或超出范围。',
        `请输入 ${min} 至 ${max} ${unit}${integer ? ' 的整数' : ''}。`,
      )
  }
  if (problems.length) return problems
  const fixed = kind === 'transformer',
    dc = kind === 'dc'
  const ordered = (...keys: string[]) => {
    for (let i = 1; i < keys.length; i++)
      if (p[keys[i]] <= p[keys[i - 1]])
        issue(keys[i], dimensions[keys[i]] + ' 必须大于 ' + dimensions[keys[i - 1]] + '。')
  }
  if (fixed) {
    if (p.coilHeight >= p.windowHeight) issue('coilHeight', '绕组上下端须与铁轭留出间隙。')
    if (p.coreGap + p.lvWidth + p.insulation + p.hvWidth >= p.windowWidth)
      issue('windowWidth', '绕组与主绝缘越窗，外侧须留有风道。')
    for (const key of ['returnWidth', 'yokeHeight']) {
      if (2 * p[key] < p.centerWidth)
        issue(
          key,
          `两条回磁支路总截面 ${2 * p[key] * p.stack} mm² 小于中柱 ${p.centerWidth * p.stack} mm²。`,
          `将${dimensions[key]}调至至少 ${p.centerWidth / 2} mm。`,
        )
    }
  } else {
    if (p.boreR <= p.rotorR)
      issue('boreR', `气隙为 ${p.boreR - p.rotorR} mm，必须大于零。`, '增大定子内半径或减小转子外半径。')
    if (p.poles % 2) issue('poles', 'N、S 极须成对，磁极数应为偶数。')
    if (p.slots % (p.poles * (dc ? 1 : 3)))
      issue('slots', '整距绕组每极每相槽数必须为整数。', `槽数应为 ${p.poles * (dc ? 1 : 3)} 的整数倍。`)
    if (p.slotHalf >= 180 / p.slots) issue('slotHalf', '相邻电枢槽重叠或未留出齿宽。')
    if (dc) ordered('shaftR', 'slotEndR', 'rotorR')
    else ordered('boreR', 'slotEndR', 'outerR')
    if (dc || kind === 'sm') {
      if (dc) ordered('boreR', 'stemR', 'coilInnerR', 'coilOuterR', 'yokeR', 'outerR')
      else ordered('shaftR', 'yokeR', 'coilInnerR', 'coilOuterR', 'stemR', 'rotorR')
      ordered('neckHalf', 'coilHalf', 'shoeHalf')
      if (p.shoeHalf >= 180 / p.poles) issue('shoeHalf', '相邻极靴重叠或未留出极间区域。')
    } else {
      ordered('shaftR', 'rotorSlotR', 'rotorR')
      if (kind === 'round' && p.rotorSlots % (2 * p.poles))
        issue('rotorSlots', '分布励磁每极两侧必须等分槽数。')
      if (kind === 'im' && p.rotorSlots <= p.poles) issue('rotorSlots', '导条数不足以表示给定电流空间波。')
      if (p.rotorSlotHalf >= (kind === 'round' ? 90 : 180) / p.rotorSlots)
        issue('rotorSlotHalf', '转子相邻槽之间没有齿宽。')
    }
  }
  return [...problems, ...validateWindings(kind, input, true)]
}

/** Coil connectivity remains checkable even for a drawing with no material
 * data. Absolute dimensions are required only for the fill test. */
export function validateWindings(kind: SectionKind, input: Input, checkFill = false): Diagnostic[] {
  const problems: Diagnostic[] = []
  const p = input.params as Geometry
  const fixed = kind === 'transformer',
    dc = kind === 'dc'
  function issue(field: string, message: string, remedy = '检查绕组表、槽边和实际引出端。') {
    problems.push({ field, message, remedy, code: 'WINDING' })
  }
  if (
    !fixed &&
    (!Number.isSafeInteger(p.slots) || !Number.isSafeInteger(p.poles) || p.poles < 2 || p.slots < 2)
  ) {
    issue('slots', '无法核验绕组，槽数及极数须为有效整数。')
    return problems
  }
  const ids = fixed
    ? ['winding.hv', 'winding.lv']
    : dc
      ? ['stator.field', 'rotor.armature']
      : [
          'stator.armature.A',
          'stator.armature.B',
          'stator.armature.C',
          kind === 'im' ? 'rotor.cage' : 'rotor.field',
        ]
  if (!Array.isArray(input.windings) || input.windings.some((w) => !w || !ids.includes(w.id))) {
    issue('windings', '绕组表缺失或包含与当前拓扑不符的绕组。')
    return problems
  }
  const validBelts = !dc && !fixed && !(p.poles % 2) && !(p.slots % (p.poles * 3))
  const slots = new Set<string>()
  for (const id of ids) {
    const list = input.windings.filter((w) => w.id === id)
    const w = list[0]
    if (
      list.length !== 1 ||
      !w.verified ||
      ![1, -1].includes(w.sign) ||
      !Number.isSafeInteger(w.turns) ||
      w.turns <= 0
    ) {
      issue(id, '绕组 ' + id + ' 的唯一标识、校验状态、匝数或方向无效。')
      continue
    }
    const phase = id.startsWith('stator.armature.') ? id.slice(-1) : undefined
    const expected = phase ? 'stator.armature' : id
    if (w.regionId !== expected || w.partId !== id)
      issue(id, `绕组 ${id} 缺少匹配的部件或导体区 ${expected}。`)
    if (phase && w.phase !== phase) issue(id, `槽边表须对应 ${phase} 相。`)
    if (
      !Array.isArray(w.terminals) ||
      w.terminals.length !== (id === 'rotor.cage' ? 0 : 2) ||
      w.terminals.some((t) => !t) ||
      new Set(w.terminals).size !== w.terminals.length
    )
      issue(id, '端子或同名端定义不完整。')
    if (fixed && (w.side !== id.slice(-2) || w.limb !== 'core.center'))
      issue(id, '高低压绕组必须对应自身端子并绕在中柱上。')
    if (id === 'rotor.cage') {
      if (w.turns !== 1) issue(id, '导条电流按单根定义，匝数应为 1。')
      continue
    }
    let area: number
    if (id.includes('armature')) {
      if (!Array.isArray(w.sides) || !w.sides.length) {
        issue(id, '没有可核对的槽边与回边表。')
        continue
      }
      const pairs = new Map<string, number[]>()
      for (const side of w.sides) {
        if (!side || !side.coil) {
          issue(id, '槽边未指定线圈。')
          continue
        }
        const key = side.slot + '/' + side.layer
        if (
          !Number.isInteger(side.slot) ||
          side.slot < 1 ||
          side.slot > p.slots ||
          ![1, -1].includes(side.sign) ||
          !(dc ? [1, 2] : [1]).includes(side.layer) ||
          slots.has(key)
        ) {
          issue(id, '槽边 ' + key + ' 重叠、越界或缺少方向。')
          continue
        }
        if (validBelts) {
          const belt = phaseBelt(side.slot, p.slots, p.poles)
          if (belt.phase !== phase || belt.sign !== side.sign)
            issue(id, `槽 ${side.slot} 应为 ${belt.phase} 相${belt.sign > 0 ? '正' : '负'}边。`)
        }
        if (dc && side.sign !== (side.layer === 1 ? 1 : -1))
          issue(id, '双层电枢线圈的起边和回边必须异层反向。')
        slots.add(key)
        const pair = pairs.get(side.coil) ?? []
        pair.push(side.slot * side.sign)
        pairs.set(side.coil, pair)
      }
      for (const [coil, pair] of pairs) {
        const start = pair.find((v) => v > 0)
        if (pair.length !== 2 || !start || !pair.includes(-(((start - 1 + p.slots / p.poles) % p.slots) + 1)))
          issue(id, '线圈 ' + coil + ' 缺少整距反向回边。')
      }
      area =
        (Math.abs(p.slotEndR ** 2 - (dc ? p.rotorR : p.boreR) ** 2) * p.slotHalf * Math.PI) /
        180 /
        (dc ? 2 : 1)
    } else if (fixed) {
      area = (id === 'winding.hv' ? p.hvWidth : p.lvWidth) * p.coilHeight
    } else if (kind === 'round') {
      area = ((p.rotorR ** 2 - p.rotorSlotR ** 2) * p.rotorSlotHalf * Math.PI) / 180
    } else area = ((p.coilOuterR ** 2 - p.coilInnerR ** 2) * (p.coilHalf - p.neckHalf) * Math.PI) / 360
    if (checkFill && w.turns * p.wireArea > area * p.fillLimit)
      issue('wireArea', w.name + ' 超出导体窗口的允许槽满率。', '减小导线截面或匝数，或扩大导体窗口。')
  }
  if (!fixed && slots.size !== p.slots * (dc ? 2 : 1))
    issue('slots', '槽边表未完整覆盖当前槽数和层数，请按当前几何重新配置绕组。')
  return problems
}
