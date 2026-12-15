import { inspect, packMachine, preflight, profiles } from '../domain/catalog'
import { change, copy, createCase, diagnostics, editWinding, type Case } from '../domain/case'
import { digest, machineKey } from '../domain/identity'
import { parseDocument } from '../domain/schema'
import { convert } from '../domain/units'
import type { Diagnostic, Family, Machine, SectionKind } from '../domain/types'

type Obj = Record<string, unknown>
export type Action = 'keep' | 'convert' | 'default' | 'skip' | 'unresolved'
export interface MigrationRow {
  field: string
  action: Action
  before: string
  target?: string
  note: string
}
export interface MigrationPreview {
  format: string
  version: string
  family?: Family
  topology?: string
  rows: MigrationRow[]
  errors: Diagnostic[]
  targetKey?: string
  sourceDigest?: string
}
interface Candidate {
  machine: Machine
  c: Case
}
const obj = (value: unknown): value is Obj => !!value && typeof value === 'object' && !Array.isArray(value)
const number = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const safeName = (value: string) => (/^[a-zA-Z0-9_.-]{1,64}$/.test(value) ? value : '未识别字段')
const currentKeys: Record<string, string> = {
  'stator.field': 'sourceField',
  'rotor.field': 'sourceField',
  'rotor.armature': 'sourceArmature',
  'stator.armature.A': 'sourceA',
  'stator.armature.B': 'sourceB',
  'stator.armature.C': 'sourceC',
  'rotor.cage': 'sourceCage',
  'winding.hv': 'sourceHV',
  'winding.lv': 'sourceLV',
}
const sections: Record<string, Record<string, string>> = {
  geometry_mm: {
    shaft_r: 'shaftR',
    rotor_yoke_r: 'yokeR',
    pole_stem_r: 'stemR',
    pole_shoe_r: 'rotorR',
    stator_bore_r: 'boreR',
    slot_end_r: 'slotEndR',
    stator_outer_r: 'outerR',
    stack: 'stack',
    coil_inner_r: 'coilInnerR',
    coil_outer_r: 'coilOuterR',
  },
  angles_deg: { neck_half: 'neckHalf', shoe_half: 'shoeHalf', coil_outer: 'coilHalf', slot_half: 'slotHalf' },
  material: { steel_mu_r: 'muIron', shaft_mu_r: 'muShaft', nonmagnetic_mu_r: 'muAir' },
  circuit: {
    r_s_ohm: 'ra',
    x_d_ohm: 'xd',
    x_q_ohm: 'xq',
    back_emf_v_per_a: 'ke',
    r_field_ohm: 'rf',
    rotational_loss_w: 'rotLoss',
    base_frequency_hz: 'baseFrequency',
  },
}

class Report {
  readonly preview: MigrationPreview = { format: '未知 JSON', version: '未提供', rows: [], errors: [] }
  row(field: string, action: Action, before: string, target?: string, note = '') {
    this.preview.rows.push({ field, action, before, target, note })
  }
  reject(field: string, message: string) {
    this.preview.errors.push({ field, code: 'MIGRATION', message })
    this.row(field, 'unresolved', '—', undefined, message)
  }
  unknown(o: Obj, fields: string[], prefix = '') {
    for (const field of Object.keys(o)) {
      if (!fields.includes(field))
        this.row(prefix + safeName(field), 'skip', '未读取', undefined, '不在该版本的可迁移字段中')
    }
  }
  expect(o: Obj, key: string, value: number | string, prefix = '') {
    if (o[key] !== value) {
      this.reject(prefix + key, '需要明确声明 ' + value + '，当前值缺失或不兼容。')
      return false
    }
    this.row(prefix + key, 'keep', String(value), String(value), '已核对')
    return true
  }
}

// A single data file only. Unknown values never enter a report or a candidate.
// Inspect nested content before trying any recognized schema, even skipped fields.
function blocked(source: Obj, report: Report) {
  let count = 0
  function visit(value: unknown, path: string): boolean {
    if (++count > 6000) {
      report.reject(path, '项目过多，请仅保留设备或工况字段。')
      return true
    }
    if (typeof value === 'string') {
      if (/(?:^|[^a-z])(?:spm|ipm|pmsm)(?:[^a-z]|$)|永磁|permanent[-_ ]?magnet/i.test(value)) {
        report.reject(path, '永磁结构（SPM / IPM）缺少转子电励磁回路，禁止映射到电励磁同步机。')
        return true
      }
      if (
        /(?:<\s*(?:script|iframe|svg)|(?:javascript|data|file|https?|ftp):|[A-Za-z]:[\\/]|\\|^\/|(?:^|\/)\.\.\/|\.(?:obj|gltf|glb|exe|dll|js|py|cmd|bat|ps1|db|sqlite)\b)/i.test(
          value,
        )
      ) {
        report.reject(path, '禁止脚本、资源路径、外部链接或数据库。')
        return true
      }
    } else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        const next = path + '.' + safeName(key)
        if (
          /(?:^|_)script|scripts?$|callback|(?:^on)(?:load|error|click)|password|secret|token|api.?key|private.?key|user(?:name)?|account|database|credential|^db$|file|path|uri$|url|href|asset|resource|attachment|command|executable|plugin|(?:^|_)src$|密钥|账号|路径|脚本/i.test(
            key,
          )
        ) {
          report.reject(next, '仅支持独立匿名配置，请移除敏感字段、脚本或资源引用。')
          return true
        }
        if (visit(child, next)) return true
      }
    }
    return false
  }
  return visit(source, 'JSON')
}

class Draft extends Report {
  private fields = new Set<string>()
  private coils = new Set<string>()
  private machine!: Machine
  private c!: Case

  private set(path: string, key: string, value: unknown, unit?: unknown) {
    const spec = this.machine.fields.find((f) => f.key === key)
    if (!spec) return this.reject(path, '目标设备不支持此参数。')
    if (this.fields.has(key)) return this.reject(path, '同一物理量被重复指定，请只保留一种来源。')
    this.fields.add(key)
    if (spec.options) {
      if (typeof value !== 'string' || !spec.options.some((o) => o.value === value && !o.disabled))
        return this.reject(path, '接法或模式不在目标设备可选范围内。')
    } else if (!number(value) || typeof unit !== 'string' || !unit)
      return this.reject(path, '必须提供有限数值和明确单位。')
    try {
      if (spec.readonly) {
        if (
          !number(value) ||
          typeof unit !== 'string' ||
          convert(value, unit, spec.unit) !== this.c.draft.params[key]
        )
          return this.reject(
            path,
            spec.label + '在当前模型固定为 ' + this.c.draft.params[key] + ' ' + spec.unit + '。',
          )
      } else change(this.machine, this.c, key, value as string | number, unit as string | undefined)
    } catch {
      return this.reject(path, '单位与 ' + spec.label + '（' + spec.unit + '）不兼容。')
    }
    const text = (v: unknown, u: unknown) => String(v) + (u ? ' ' + u : '')
    this.row(
      path,
      unit === spec.unit || spec.options ? 'keep' : 'convert',
      text(value, unit),
      key + ' = ' + text(this.c.draft.params[key], spec.unit),
      spec.label,
    )
  }

  private quantity(path: string, key: string, raw: unknown) {
    const spec = this.machine.fields.find((f) => f.key === key)
    if (spec?.options) return this.set(path, key, raw)
    if (!obj(raw)) return this.reject(path, '缺少数值与单位对象。')
    this.unknown(raw, ['value', 'unit'], path + '.')
    this.set(path, key, raw.value, raw.unit)
  }

  private winding(path: string, value: unknown) {
    if (!obj(value)) return this.reject(path, '绕组必须是包含标识、端子和方向的对象。')
    const w = this.machine.windings.find((w) => w.id === value.id)
    if (!w || this.coils.has(w.id)) return this.reject(path + '.id', '未知或重复的绕组标识。')
    this.coils.add(w.id)
    this.row(path + '.id', 'keep', w.id, w.id, w.name)
    if (w.phase !== undefined) this.expect(value, 'phase', w.phase, path + '.')
    else if ('phase' in value) this.reject(path + '.phase', '该绕组没有交流相别。')
    if (w.side !== undefined) this.expect(value, 'side', w.side, path + '.')
    else if ('side' in value) this.reject(path + '.side', '该绕组没有高低压侧属性。')
    const { turns, direction, terminals } = value
    if (!number(turns) || !Number.isSafeInteger(turns) || turns < 1 || turns > 1000000)
      this.reject(path + '.turns', '请指定 1 至 1,000,000 的整数匝数。')
    else if (direction !== 1 && direction !== -1) this.reject(path + '.direction', '须明确绕向 +1 或 −1。')
    else if (
      !Array.isArray(terminals) ||
      terminals.length !== w.terminals.length ||
      terminals.some((t) => !w.terminals.includes(t)) ||
      new Set(terminals).size !== terminals.length
    )
      this.reject(path + '.terminals', '端子与绕组归属不符。')
    else {
      editWinding(this.c, w.id, { turns, sign: direction, terminals })
      const label =
        turns + ' 匝 · ' + (direction === 1 ? '+1' : '−1') + ' · ' + (terminals.join(' → ') || '闭合导电笼')
      this.row(path + '.turns / direction / terminals', 'keep', label, w.id + ' · ' + label)
    }
    this.quantity(path + '.current', currentKeys[w.id], value.current)
    this.unknown(value, ['id', 'phase', 'side', 'turns', 'direction', 'terminals', 'current'], path + '.')
  }

  private structured(source: Obj) {
    const known = ['format', 'version', 'family', 'topology', 'phases', 'windings', 'parameters']
    if (this.machine.family === 'tx') known.push('core', 'arrangement', 'cooling')
    this.unknown(source, known)
    if (!Array.isArray(source.windings) || source.windings.length !== this.machine.windings.length)
      this.reject(
        'windings',
        '须逐项提供全部 ' + this.machine.windings.length + ' 个绕组，不接受省略或重复。',
      )
    else source.windings.forEach((w, i) => this.winding('windings[' + i + ']', w))
    if (!obj(source.parameters)) return this.reject('parameters', '缺少参数对象。')
    for (const [key, value] of Object.entries(source.parameters)) {
      const path = 'parameters.' + safeName(key)
      if (!this.machine.fields.some((f) => f.key === key))
        this.reject(path, '无法确认物理含义，请移出参数表后再核对。')
      else this.quantity(path, key, value)
    }
  }

  private smDevice(o: Obj) {
    this.unknown(o, [
      'schema_version',
      'machine_id',
      'revision',
      'topology',
      'winding',
      ...Object.keys(sections),
    ])
    for (const [section, mapping] of Object.entries(sections)) {
      const raw = o[section]
      if (!obj(raw)) {
        this.reject(section, '缺少有效的参数分组。')
        continue
      }
      this.unknown(raw, Object.keys(mapping), section + '.')
      for (const [from, to] of Object.entries(mapping)) {
        const unit = this.machine.fields.find((f) => f.key === to)!.unit
        this.set(section + '.' + from, to, raw[from], unit)
      }
    }
    const w = o.winding
    if (!obj(w)) return this.reject('winding', '缺少绕组声明。')
    this.unknown(w, ['poles', 'slots', 'phases', 'turns_per_pole', 'connection', 'pole_zero'], 'winding.')
    this.expect(w, 'phases', 3, 'winding.')
    this.expect(w, 'pole_zero', 'north_at_pos_x', 'winding.')
    this.set('winding.poles', 'poles', w.poles, '个')
    this.set('winding.slots', 'slots', w.slots, '个')
    this.set('winding.connection', 'connection', w.connection)
    const n = w.turns_per_pole
    if (!number(n) || !Number.isSafeInteger(n) || n < 1 || n > 1000000)
      return this.reject('winding.turns_per_pole', '每极匝数须为正整数。')
    editWinding(this.c, 'rotor.field', { turns: n })
    this.coils.add('rotor.field')
    this.row(
      'winding.turns_per_pole',
      'keep',
      String(n),
      'rotor.field · ' + n + ' 匝/极',
      '端子和方向采用内置绕组',
    )
  }

  private smCase(o: Obj) {
    this.expect(o, 'mode', 'motor')
    this.expect(o, 'reference_axis', 'phase_A_voltage')
    this.expect(o, 'solver_id', 'sm-dq-rms.v1')
    this.set('line_voltage_v', 'voltage', o.line_voltage_v, 'V')
    this.set('frequency_hz', 'frequency', o.frequency_hz, 'Hz')
    this.set('load_torque_nm', 'load', o.load_torque_nm, 'N·m')
    this.set('initial_field_a', 'field', o.initial_field_a, 'A')
    const a = o.field_currents_a
    if (
      !Array.isArray(a) ||
      a.length < 1 ||
      a.length > 501 ||
      !a.includes(o.initial_field_a) ||
      a.some((v, i) => !number(v) || v <= 0 || (i > 0 && v <= a[i - 1]))
    )
      this.reject('field_currents_a', '需要包含起始励磁的严格递增正值序列。')
    else
      this.row(
        'field_currents_a',
        'skip',
        a.join('、') + ' A',
        undefined,
        '旧扫点仅供复查，本次只导入起始工况',
      )
    this.unknown(o, [
      'schema_version',
      'machine_id',
      'model_revision',
      'mode',
      'solver_id',
      'reference_axis',
      'line_voltage_v',
      'frequency_hz',
      'load_torque_nm',
      'initial_field_a',
      'field_currents_a',
    ])
  }

  private profile(o: Obj): SectionKind | undefined {
    const p = this.preview
    const structured = o.format === 'EasyMotorLab.legacy'
    const version = structured ? o.version : o.schema_version
    p.version = number(version) ? String(version) : '缺失或未知'
    if (structured) {
      p.format = 'EasyMotorLab.legacy'
      if (version !== 1 || 'schema_version' in o) {
        this.reject('version', '仅支持单一的版本号 1。')
        return
      }
      if (o.family === 'tx') {
        p.family = 'tx'
        this.expect(o, 'topology', 'transformer')
        this.expect(o, 'phases', 1)
        this.expect(o, 'core', 'shell')
        this.expect(o, 'arrangement', 'concentric')
        this.expect(o, 'cooling', 'dry')
        if (!p.errors.length) return 'transformer'
        return
      }
      const kind = (Object.keys(profiles) as SectionKind[]).find(
        (k) => o.topology === profiles[k].topology && o.family === profiles[k].family,
      )
      if (!kind || kind === 'transformer') {
        this.reject('topology', '未识别的设备族或物理拓扑。')
        return
      }
      this.expect(o, 'phases', kind === 'dc' ? 0 : 3)
      return kind
    }
    if ('format' in o || 'version' in o || version !== 1) {
      this.reject('format', '需要已知格式和主版本 1。')
      return
    }
    const device = 'topology' in o
    p.format = device ? 'SM4 设备' : 'SM4 电动工况'
    this.expect(o, 'machine_id', 'sm.salient.4p')
    this.expect(o, device ? 'revision' : 'model_revision', 'teaching-r1')
    if (device) this.expect(o, 'topology', 'wound_salient')
    return p.errors.length ? undefined : 'sm'
  }

  build(source: string, library: Machine[]): Candidate | undefined {
    const p = this.preview
    const o = parseDocument(source, 1024 * 1024)
    if (!obj(o)) {
      this.reject('JSON', '请选择单个 JSON 对象。')
      return
    }
    if (o.format === 'EasyMotorLab.legacy') {
      p.format = 'EasyMotorLab.legacy'
      if (number(o.version)) p.version = String(o.version)
      if (o.family === 'dc' || o.family === 'im' || o.family === 'sm' || o.family === 'tx')
        p.family = o.family
    }
    if (blocked(o, this)) return
    if ('ring_list' in o || ('windings' in o && o.format !== 'EasyMotorLab.legacy')) {
      this.reject('windings', '不支持混合结构或隐含绕组。请单独提供带稳定标识和端子的 windings 清单。')
      return
    }
    const kind = this.profile(o)
    if (!kind) return
    p.family = profiles[kind].family
    p.topology = profiles[kind].topology
    const bases = library.filter(
      (m) => m.kind === kind && m.distribution === 'builtin' && inspect(m).redistributable,
    )
    if (bases.length !== 1) {
      this.reject('topology', '缺少唯一可核验的内置模板，无法建立草稿。')
      return
    }
    const m = (this.machine = copy(bases[0]))
    const c = (this.c = createCase(m))
    if (o.format === 'EasyMotorLab.legacy') this.structured(o)
    else if ('topology' in o) this.smDevice(o)
    else this.smCase(o)
    if (p.errors.length) return
    for (const field of m.fields)
      if (!this.fields.has(field.key))
        this.row(
          field.key,
          'default',
          '—',
          String(m.defaults[field.key]) + ' ' + field.unit,
          field.label + ' · 内置模板',
        )
    for (const w of m.windings)
      if (!this.coils.has(w.id))
        this.row(
          w.id,
          'default',
          '—',
          w.turns + ' 匝 · ' + w.terminals.join(' → '),
          '端子、匝向和槽边取自内置绕组',
        )
    for (const issue of diagnostics(m, c)) this.reject(issue.field, issue.message)
    if (p.errors.length) return
    m.revision = 'local-' + digest([machineKey(m), p.format, c.draft]).slice(0, 16)
    m.name += ' · 迁移副本'
    m.distribution = 'local'
    m.source = p.format + ' v1 · 只读迁移至内置教学模板，源参数位于未提交草稿。'
    m.evidence = m.evidence
      .filter((e) => e.level === 'L1' || e.level === 'L2')
      .map((e) => ({ ...e, scope: '仅内置模型 · ' + e.scope }))
    m.limits.push('旧工程的历史结果、资产许可和实机校准均未迁入。')
    c.name = '迁移工况'
    c.draftId = Math.max(c.draftId, 1)
    const checked = preflight(packMachine(m), library)
    for (const err of checked.errors) this.reject(err.field, err.message)
    if (p.errors.length) return
    if (library.some((item) => machineKey(item) === machineKey(m))) {
      this.reject('revision', '该本地修订已存在，未覆盖已有工况。')
      return
    }
    p.sourceDigest = digest(source)
    p.targetKey = machineKey(m)
    return { machine: m, c }
  }
}

/** Preview exposes no writable target. Confirm always reconstructs against the
 * current library and verifies both the source and the previewed identity. */
export function previewMigration(source: string, library: Machine[]): MigrationPreview {
  const draft = new Draft()
  try {
    draft.build(source, library)
  } catch {
    draft.reject('JSON', '内容损坏、结构过深或超出支持范围，请检查 UTF-8 JSON。')
  }
  return draft.preview
}
export function confirmMigration(source: string, library: Machine[], preview: MigrationPreview): Candidate {
  if (!preview.targetKey || preview.errors.length || preview.sourceDigest !== digest(source))
    throw new Error('源文件或预检状态已变化，请重新预检。')
  const draft = new Draft()
  const next = draft.build(source, library)
  if (!next || draft.preview.targetKey !== preview.targetKey)
    throw new Error(draft.preview.errors[0]?.message ?? '目标修订已变化。')
  return next
}
