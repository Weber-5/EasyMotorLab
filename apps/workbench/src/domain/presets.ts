import { assemblyParts, defaultWindings } from '../assembly'
import { validateWires } from '../lab'
import { builtins, initialInput, inspect } from './catalog'
import { copy } from './case'
import { digest, lookup, machineKey } from './identity'
import { id } from './schema'
import type { Input, Machine } from './types'

export interface PresetForm {
  id: string
  name: string
  revision: string
  ratings: Record<string, number>
}
const templates = builtins()
const originalDigests = new Map(templates.map((m) => [machineKey(m), digest(m)]))

/** The nameplate supplies meter bases. Neither a trial nor a field snapshot
 * determines a rating. Preserve assumed slip when proposing another pole count. */
export function presetDefaults(m: Machine, input: Input): PresetForm {
  const ratings = { ...m.ratings }
  if (m.family === 'im' && input.params.poles !== m.defaults.poles)
    ratings.speed = Number(
      ((ratings.speed * Number(m.defaults.poles)) / Number(input.params.poles)).toPrecision(7),
    )
  return {
    name: (m.name + ' · 课堂预设').slice(0, 48),
    id: 'lesson.' + crypto.randomUUID().slice(0, 12),
    revision: '1.0',
    ratings,
  }
}

export function presetRatings(base: Machine, input: Input, form: PresetForm) {
  const r = Object.fromEntries(Object.keys(base.ratings).map((key) => [key, form.ratings[key]]))
  const p = input.params
  if (base.family === 'tx') {
    const [hv, lv] = ['hv', 'lv'].map((side) => input.windings.find((w) => w.side === side)?.turns)
    if (!hv || !lv || hv <= lv) throw new Error('高压绕组的匝数应多于低压绕组。请核对两个绕组的匝数。')
    r.lvVoltage = (r.voltage * lv) / hv
    r.current = r.power / r.voltage
    r.lvCurrent = r.power / r.lvVoltage
  } else {
    if (base.family === 'sm') r.speed = (120 * r.frequency) / Number(p.poles)
    if (base.family === 'im' && r.speed >= (120 * r.frequency) / Number(p.poles))
      throw new Error('笼型机额定转速应低于按额定频率和当前极数求得的同步转速。')
    r.load = (r.power * 30) / (Math.PI * r.speed)
    if (base.family === 'dc' && p.excitation === 'shunt') r.field = r.voltage / Number(p.rf)
    if ('field' in r) r.fieldVoltage = r.field * Number(p.rf)
  }
  if (
    !Object.values(r).every(
      (v) => typeof v === 'number' && v > 0 && Number.isFinite(v) && Number.isFinite(20 * v),
    )
  )
    throw new Error('额定量应为正的有限数值，请检查各项输入。')
  return r
}

function build(base: Machine, input: Input, form: PresetForm): Machine {
  const name = form.name.trim()
  if (!name || name.length > 48 || /[\r\n\t]/.test(name))
    throw new Error('请输入 1 至 48 个字符的单行预设名称。')
  if (!id.safeParse(form.id).success || !id.safeParse(form.revision).success)
    throw new Error('标识和修订须以字母或数字开头，可包含点、下划线、加号、减号，最长 96 个字符。')
  const m = copy(base)
  m.id = form.id
  m.revision = form.revision
  m.name = name
  m.shortName = Array.from(name).slice(0, 8).join('').trim()
  m.template = { id: base.id, revision: base.revision }
  m.distribution = 'local'
  m.source =
    '本机教学预设 · 基于 ' + machineKey(base) + ' 的参数化教学结构。额定量仅供设置虚拟仪表，未做实机标定。'
  m.evidence = base.evidence
    .filter((e) => e.level === 'L1' || e.level === 'L2')
    .map((e) => ({ ...e, scope: '仅适用于内置模型方法 · ' + e.scope }))
  m.limits.push('本预设没有独立标定。改变几何或匝数后，请另行核对等效参数与额定量。')
  m.defaults = copy(input.params)
  const p = m.defaults
  if (m.family !== 'tx') {
    const tail = {
      sm: '集中励磁',
      round: '分布励磁',
      im: p.rotorSlots + ' 根导条',
      dc: '他励 / 并励',
      transformer: '',
    }
    m.variant = p.poles + ' 极 · ' + p.slots + ' 槽 · ' + tail[m.kind]
  }
  m.parts = assemblyParts(base.kind, p)
  m.windings = defaultWindings(base.kind, p)
  for (const w of m.windings) {
    const given = input.windings.find((z) => z.id === w.id)
    if (!given || !given.verified || digest(given.sides ?? []) !== digest(w.sides ?? []))
      throw new Error(w.name + ' 槽边和拓扑与模板不匹配。')
    const terminals = given.sign === w.sign ? w.terminals : [...w.terminals].reverse()
    if (digest(terminals) !== digest(given.terminals)) throw new Error(w.name + ' 的绕向与端序冲突。')
    w.turns = given.turns
    w.sign = given.sign
    w.terminals = [...given.terminals]
  }
  if (m.windings.length !== input.windings.length) throw new Error('当前绕组表不完整。')
  m.ratings = presetRatings(base, input, form)
  const validation = inspect(m)
  if (validation.errors.length || Object.keys(validation.restricted).length)
    throw new Error(validation.errors[0]?.message ?? Object.values(validation.restricted)[0])
  const wire = validateWires(m, input)[0]
  if (wire) throw new Error(wire.message)
  return m
}

/** A local flag alone is not proof that the package has only built-in
 * geometry. Re-create the allowlisted projection before enabling local export. */
export function userPreset(m: Machine): boolean {
  if (!m.template || m.distribution !== 'local') return false
  try {
    const base = lookup(templates, machineKey(m.template))
    if (!base) return false
    return digest(build(base, initialInput(m), m)) === digest(m)
  } catch {
    return false
  }
}

export function snapshotPreset(source: Machine, input: Input, form: PresetForm, library: Machine[]) {
  const key = machineKey(form)
  if (lookup(library, key) || lookup(templates, key))
    throw new Error(key + ' 已存在。请使用新标识或新修订，原设备保持不变。')
  const template =
    originalDigests.get(machineKey(source)) === digest(source)
      ? source
      : source.template && userPreset(source)
        ? lookup(templates, machineKey(source.template))
        : undefined
  if (!template) throw new Error('来源或结构无法与内置模板核对。请保存在项目中。')
  return build(template, input, form)
}
