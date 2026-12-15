import seeds from '../../../../assets/teaching/catalog.json'
import type { Diagnostic, Input, Machine, ParamSpec, SectionKind, ViewId } from './types'
import { assemblyParts, defaultWindings } from '../assembly'
import { electricalDefaults, electricalFields, elements, quantities, validateElectrical } from '../electrical'
import { defaultGeometry, fieldDefaults, fieldFields, fieldRegions, validateField } from '../field'
import { validateWindings } from '../field/parameters'
import { defaultWires, devicePorts, experimentIds, teachingRatings } from '../lab'
import { digest, lookup, machineKey } from './identity'
import { bindingsFor } from './links'
import { packageSchema, parseDocument } from './schema'

export const profiles = {
  dc: { family: 'dc', topology: 'brushed-field' },
  im: { family: 'im', topology: 'cage' },
  sm: { family: 'sm', topology: 'wound-salient' },
  round: { family: 'sm', topology: 'wound-round' },
  transformer: { family: 'tx', topology: 'single-shell-concentric-dry' },
} as const
export const familyNames = {
  dc: '直流电机',
  im: '异步电机',
  sm: '同步电机',
  tx: '变压器',
} as const
export const evidenceNames = {
  L0: '概念草图',
  L1: '教材约束',
  L2: '数值校核',
  L3: '独立软件对照',
  L4: '实物标定',
} as const
const ambient: ParamSpec = {
  key: 'ambient',
  label: '环境温度',
  unit: '°C',
  group: 'model',
  min: -273.15,
  max: 200,
  note: '仅记录环境条件。电阻采用给定值，模型未包含温升或热漂移。',
}

export function builtins(): Machine[] {
  return seeds.map(
    ({ id, revision, name, shortName, kind: key, variant, assumptions, limits, comparison }) => {
      const kind = key as SectionKind
      const defaults = {
        ...defaultGeometry(kind),
        ...fieldDefaults(kind),
        ...electricalDefaults(kind),
        ambient: 20,
      }
      const evidence: Machine['evidence'] = [
        { level: 'L1', scope: '端口方向、结构和等效方程依据设计说明书第 5 至 18 节。' },
        { level: 'L2', scope: '稳态端点与功率平衡、静磁平板解析和制造解收敛校核。' },
      ]
      if (comparison) evidence.push({ level: 'L3', scope: comparison })
      return {
        schema: 1,
        id,
        revision,
        kind,
        name,
        shortName,
        variant,
        ...profiles[kind],
        source: 'EasyMotorLab 教学合成 · 尺寸与额定量为示教设定，等效参数独立给定，未经台架标定。',
        distribution: 'builtin',
        dimensional: true,
        frame: 'Z_UP_MM',
        ratings: teachingRatings(kind),
        evidence,
        assumptions: [...assumptions, '静磁采用线性材料，外边界 Az = 0，不含三维端部效应。'],
        limits: [...limits, '几何或匝数变化不自动拟合稳态等效参数。不得用作实物铭牌、接线或选型依据。'],
        defaults,
        fields: [...electricalFields(kind), { ...ambient }, ...fieldFields(kind)],
        parts: assemblyParts(kind, defaults),
        windings: defaultWindings(kind, defaults),
        regions: fieldRegions(kind),
        ports: devicePorts(kind),
        elements: elements(kind),
        quantities: Object.keys(quantities(kind)),
        bindings: bindingsFor(kind),
        experiments: experimentIds(kind),
      }
    },
  )
}

export function initialInput(machine: Machine): Input {
  return {
    params: { ...machine.defaults },
    windings: JSON.parse(JSON.stringify(machine.windings)),
    wires: defaultWires(machine, machine.defaults),
  }
}

export interface Inspection {
  machine?: Machine
  errors: Diagnostic[]
  restricted: Partial<Record<ViewId, string>>
  redistributable: boolean
  notices: string[]
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((key) => b.includes(key))
const refs = (items: { id: string }[]) => items.map((item) => item.id)
const trusted = new Set(builtins().map(digest))
// A machine definition belongs to one immutable revision. Cache only the
// resulting restrictions, never any draft or result data.
const restrictions = new WeakMap<Machine, Inspection['restricted']>()
export function capabilities(machine: Machine) {
  let cached = restrictions.get(machine)
  if (!cached) {
    cached = inspect(machine).restricted
    restrictions.set(machine, cached)
  }
  return cached
}
export function inspect(machine: Machine): Inspection {
  const m = machine
  const k = m.kind
  const errors: Diagnostic[] = [],
    notices: string[] = []
  const restricted: Inspection['restricted'] = {}
  function error(field: string, message: string) {
    errors.push({ field, message, code: 'PACK-02', remedy: '更正设备清单中的标识或引用，再重新预检。' })
  }
  function reduce(view: ViewId, message: string) {
    restricted[view] = restricted[view] ? restricted[view] + ' ' + message : message
  }
  function unique(group: string, values: string[]) {
    const seen = new Set<string>()
    for (const value of values) {
      if (seen.has(value)) error(group + '.' + value, '标识重复')
      seen.add(value)
    }
    return seen
  }
  if (m.family !== profiles[k].family || m.topology !== profiles[k].topology)
    error(m.id, '设备族或拓扑与参数化结构不匹配。')
  const index = {
    parts: unique('parts', refs(m.parts)),
    regions: unique('regions', m.regions),
    windings: unique('windings', refs(m.windings)),
    ports: unique('ports', refs(m.ports)),
    quantities: unique('quantities', m.quantities),
    elements: unique('elements', m.elements),
    fields: unique(
      'fields',
      m.fields.map((f) => f.key),
    ),
  }
  unique('bindings', refs(m.bindings))
  unique(
    'nodes',
    m.parts.flatMap((p) => p.nodes),
  )
  unique('experiments', m.experiments)
  function requireRefs(owner: string, target: keyof typeof index, values: string[]) {
    for (const value of values)
      if (!index[target].has(value)) error(owner, '未找到 ' + target + ' 中的 ' + value)
  }
  const parents = new Map(m.parts.map((p) => [p.id, p.parentId]))
  for (const part of m.parts) {
    requireRefs(part.id, 'regions', part.regions)
    const seen = new Set<string>([part.id])
    for (let next = part.parentId; next; next = parents.get(next)) {
      if (seen.has(next)) {
        error(part.id, '装配树成环，经过 ' + next)
        break
      }
      requireRefs(part.id, 'parts', [next])
      seen.add(next)
    }
    if (part.order === 0) notices.push(part.name + ' 未声明拆装轨迹。')
  }
  for (const b of m.bindings) {
    for (const target of ['parts', 'regions', 'elements', 'quantities'] as const)
      requireRefs(b.id, target, b[target])
    requireRefs(b.id, 'fields', Object.keys(b.when ?? {}))
    if (b.kind === 'equivalent' && b.parts.length) error(b.id, '数学等值不能映射为可拆零件。')
  }
  unique(
    'terminals',
    m.windings.flatMap((w) => w.terminals),
  )
  for (const w of m.windings) {
    requireRefs(w.id, 'parts', [w.partId, ...(w.limb ? [w.limb] : [])])
    requireRefs(w.id, 'regions', [w.regionId])
    requireRefs(w.id, 'ports', w.terminals)
    for (const t of w.terminals) {
      if (m.ports.find((p) => p.id === t)?.windingId !== w.id) error(w.id, '端子 ' + t + ' 归属错误。')
    }
  }
  for (const port of m.ports) {
    if (port.windingId && m.windings.length) requireRefs(port.id, 'windings', [port.windingId])
    const expected = devicePorts(k).find((p) => p.id === port.id)
    if (
      !expected ||
      expected.kind !== port.kind ||
      port.windingId !== expected.windingId ||
      port.polarity !== expected.polarity ||
      port.direction !== expected.direction
    )
      error(port.id, '端子极性、所属绕组或介质类型与拓扑不兼容。')
  }

  const expectedFields = [...electricalFields(k), ambient, ...fieldFields(k)]
  const missing = (f: ParamSpec) => !(f.key in m.defaults) || !index.fields.has(f.key)
  for (const expected of expectedFields.filter(missing)) {
    const reason = '缺少 ' + expected.label + '（' + expected.key + '）。'
    if (['model', 'operation'].includes(expected.group)) reduce('electrical', reason)
    else reduce('field', reason)
    if (expected.group === 'geometry' && expected.key in defaultGeometry(k)) reduce('assembly', reason)
  }
  for (const value of [...Object.keys(m.defaults), ...index.fields]) {
    if (!expectedFields.some((f) => f.key === value)) error(value, '无法识别参数。')
  }
  for (const f of m.fields) {
    requireRefs(f.key, 'fields', Object.keys(f.when ?? {}))
    const expected = expectedFields.find((s) => s.key === f.key)
    if (!expected) continue
    if (expected.unit !== f.unit || expected.group !== f.group || !!expected.options !== !!f.options)
      error(f.key, '字段量纲、分组或类型与模型不一致。')
    if (f.min !== undefined && f.max !== undefined && f.min > f.max) error(f.key, '上下限颠倒。')
    if ((f.options ?? []).some((o) => !expected.options?.some((e) => e.value === o.value)))
      error(f.key, '含不支持的接法。')
    if (missing(f)) continue
    const v = m.defaults[f.key]
    if (
      f.options
        ? !f.options.some((o) => o.value === v && !o.disabled)
        : typeof v !== 'number' ||
          (f.integer && !Number.isInteger(v)) ||
          v < (f.min ?? -Infinity) ||
          v > (f.max ?? Infinity)
    )
      error(f.key, '预设值不符合声明的类型和范围。')
  }
  if (!m.parts.length) reduce('assembly', '缺少装配清单。')
  if (!m.dimensional) {
    reduce('field', '几何仅作比例示教，缺少绝对尺寸依据。')
    notices.push('仅可观察比例，不提供绝对测量。')
  }
  const missingCoils = !m.windings.length || m.windings.some((w) => !w.verified)
  if (missingCoils) {
    reduce('field', '绕组回边或匝向未经核验。')
    reduce('electrical', '绕组拓扑不完整。')
  }
  if (!sameSet(refs(devicePorts(k)), refs(m.ports))) reduce('electrical', '设备端口清单不完整。')
  if (!sameSet(elements(k), m.elements) || !sameSet(Object.keys(quantities(k)), m.quantities))
    reduce('electrical', '电气元件或量表与当前模型不匹配。')
  if (!sameSet(fieldRegions(k), m.regions)) reduce('field', '物理区域或材料指派不完整。')
  if (!restricted.assembly) {
    try {
      const expected = assemblyParts(k, m.defaults)
      if (!sameSet(refs(expected), refs(m.parts))) error('parts', '装配与参数化场景的部件标识不一致。')
      for (const p of expected) {
        const part = m.parts.find((item) => item.id === p.id)
        if (!part || !sameSet(p.nodes, part.nodes) || p.rotating !== part.rotating)
          error(p.id, '旋转组或节点不一致，预期 ' + p.nodes.join('、'))
      }
    } catch {
      error(m.id, '预设尺寸与槽极参数不能生成有效装配。')
    }
  }
  const input = initialInput(m)
  if (!missingCoils) {
    const topology = validateWindings(k, input)
    if (topology.length) {
      errors.push(...topology)
      reduce('electrical', '槽边、回边或绕组端子不完整。')
      reduce('field', '绕组拓扑未通过核验。')
    }
  }
  if (!restricted.field) errors.push(...validateField(k, input))
  if (!restricted.electrical) errors.push(...validateElectrical(k, input))
  if (!m.evidence.some((e) => ['L2', 'L3', 'L4'].includes(e.level))) {
    reduce('lab', '没有数值核验，不能认定为有效测量。')
    notices.push('校验依据不足，只能查阅教学关系。')
  }
  if (!sameSet(m.experiments, experimentIds(k))) reduce('lab', '缺少兼容的实验任务。')
  if (Object.keys(teachingRatings(k)).some((key) => !m.ratings[key]))
    reduce('lab', '缺少合成额定量或仪表依据。')
  if (restricted.electrical) reduce('lab', restricted.electrical)
  const redistributable = trusted.has(digest(m)) && errors.length === 0
  if (!redistributable)
    notices.push('仅供本地审阅。来源、使用权和证据由导入者声明，未经本项目核实，不随软件分发。')
  return { machine: m, errors, restricted, redistributable, notices }
}

export function packMachine(machine: Machine) {
  return JSON.stringify(
    {
      format: 'EasyMotorLab.machine',
      version: 1,
      key: machineKey(machine),
      sha256: digest(machine),
      machine,
    },
    null,
    2,
  )
}
function checkConflict(machine: Machine, library: Machine[]) {
  const current = lookup(library, machineKey(machine))
  if (current && digest(current) !== digest(machine))
    throw new Error(machineKey(machine) + ' 内容冲突。请另设修订或标识，原设备已保留。')
  return current
}
export function preflight(source: string, library: Machine[]): Inspection {
  try {
    const parsed = packageSchema.safeParse(parseDocument(source))
    if (!parsed.success) {
      const issues = parsed.error.issues
        .slice(0, 6)
        .map((issue) => (issue.path.join('.') || '设备包') + '（' + issue.code + '）')
      throw new Error('不支持的设备包格式或字段。请检查 ' + issues.join('、'))
    }
    const { key, sha256, machine } = parsed.data
    if (key !== machineKey(machine) || sha256 !== digest(machine))
      throw new Error(key + ' 身份或 SHA-256 校验与内容不一致。请从原始设备重新导出。')
    checkConflict(machine, library)
    return inspect(machine)
  } catch (e) {
    return {
      errors: [
        { field: 'package', code: 'PACK-01', message: e instanceof Error ? e.message : '设备包不可读。' },
      ],
      notices: [],
      restricted: {},
      redistributable: false,
    }
  }
}
export function acceptPack(preview: Inspection, library: Machine[]): Machine[] {
  if (!preview.machine || preview.errors.length)
    throw new Error(preview.errors[0]?.message ?? '未选择有效设备。')
  const machine = preview.machine
  if (checkConflict(machine, library)) return library
  if (inspect(machine).errors.length) throw new Error('预览已变化，请重新核验。')
  return [...library, machine]
}
