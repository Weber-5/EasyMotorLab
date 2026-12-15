import { defaultWindings } from '../assembly'
import { validateElectrical } from '../electrical'
import { validateField } from '../field'
import { defaultWires, validateWires, wireNodes } from '../lab'
import { initialInput, capabilities } from './catalog'
import { canonical } from './identity'
import { applies } from './links'
import type { Diagnostic, Input, Machine, Winding, Wire } from './types'
import { convert, numeric } from './units'

export interface Case {
  name: string
  revision: number
  draftId: number
  baseRevision: number
  committed: Input
  draft: Input
}
export function copy<T>(plain: T): T {
  return JSON.parse(JSON.stringify(plain)) as T
}
export function createCase(machine: Machine): Case {
  const committed = initialInput(machine)
  return { name: '工况 1', revision: 1, draftId: 0, baseRevision: 1, committed, draft: copy(committed) }
}
function verify(c: Case, base = c.baseRevision) {
  if (c.revision !== base || c.baseRevision !== base)
    throw new Error('工况修订已更新，请先核对差异。原输入未覆盖。')
}
export function changedKeys(c: Case) {
  const a = c.draft,
    b = c.committed
  const keys = Object.keys(a.params).filter((key) => a.params[key] !== b.params[key])
  if (canonical(a.wires) !== canonical(b.wires)) keys.push('wires')
  for (const w of a.windings) {
    const prior = b.windings.find((p) => p.id === w.id)
    if (!prior || canonical(w) !== canonical(prior)) keys.push(w.id)
  }
  return keys
}
export function dirty(c: Case) {
  return c.draftId > 0 && changedKeys(c).length > 0
}
export function patchWires(c: Case, wires: Wire[], base?: number) {
  verify(c, base)
  c.draft.wires = copy(wires)
  c.draftId++
}
export function editWinding(
  c: Case,
  id: string,
  update: Partial<Pick<Winding, 'turns' | 'sign' | 'terminals'>>,
  base?: number,
) {
  verify(c, base)
  const w = c.draft.windings.find((item) => item.id === id)
  if (!w) throw new Error('绕组标识已失效，未更改其他线圈。')
  Object.assign(w, copy(update))
  c.draftId++
}
function refreshLayout(m: Machine, c: Case) {
  try {
    const { slots, poles } = c.draft.params
    const coils = defaultWindings(m.kind, { slots, poles })
    for (const winding of c.draft.windings) {
      const updated = coils.find((w) => w.id === winding.id)
      if (updated?.sides) {
        winding.sides = updated.sides
        winding.note = updated.note
      }
    }
  } catch {
    // Invalid intermediate slot counts must remain editable. The validator
    // diagnoses them and the last consistent coil table stays available.
  }
}
const connectionKeys = ['supply', 'secondary', 'connection', 'sequence', 'excitation']
export function change(m: Machine, c: Case, key: string, raw: string | number, unit?: string, base?: number) {
  verify(c, base)
  const spec = m.fields.find((f) => f.key === key)
  if (!spec || spec.readonly || !(key in m.defaults)) throw new Error('当前设备修订不支持编辑此字段。')
  const value = numeric(raw)
  let next: string | number
  if (spec.options || value === undefined) next = String(raw)
  else next = convert(value, unit ?? spec.unit, spec.unit)
  const input = c.draft
  const prior = c.committed.params[key]
  if (
    unit &&
    unit !== spec.unit &&
    typeof prior === 'number' &&
    typeof next === 'number' &&
    Math.abs(next - prior) <= 4 * Number.EPSILON * Math.abs(prior)
  )
    next = prior
  if (input.params[key] === next) return
  const guided =
    connectionKeys.includes(key) &&
    canonical(wireNodes(defaultWires(m, input.params))) === canonical(wireNodes(input.wires))
  input.params[key] = next
  if (guided) input.wires = defaultWires(m, input.params)
  if (['slots', 'poles'].includes(key)) refreshLayout(m, c)
  c.draftId++
}
export function diagnostics(m: Machine, c: Case): Diagnostic[] {
  const a = c.draft
  const limited = capabilities(m)
  const problems: Diagnostic[] = []
  function problem(field: string, message: string, remedy?: string) {
    problems.push({ field, code: 'INPUT-01', message, remedy })
  }
  if (c.revision !== c.baseRevision) problem('revision', '草稿基于旧修订。', '放弃草稿后从当前修订重新编辑。')
  for (const f of m.fields) {
    if (!(f.key in m.defaults)) continue
    const x = a.params[f.key]
    if (!applies(f.when, a.params) && !(typeof x === 'string' && !f.options)) continue
    if (f.options) {
      if (!f.options.some((o) => o.value === x && !o.disabled))
        problem(f.key, f.label + ' 选项不兼容。', '请从可用选项中选择。')
    } else if (
      typeof x !== 'number' ||
      !Number.isFinite(x) ||
      (f.integer && !Number.isSafeInteger(x)) ||
      x < (f.min ?? -Infinity) ||
      x > (f.max ?? Infinity)
    ) {
      const bounds = (f.min !== undefined ? '≥ ' + f.min : '') + (f.max !== undefined ? ' ≤ ' + f.max : '')
      problem(
        f.key,
        f.label + ' 的输入「' + (x === '' ? '空' : String(x)) + '」无效。',
        '请输入' + (f.integer ? '整数' : '有限数') + ' ' + bounds + ' ' + f.unit,
      )
    }
  }
  const used = new Set<string>()
  for (const w of a.windings) {
    const physical = m.windings.find((p) => p.id === w.id)
    if (!physical || !w.verified) problem(w.id, '绕组未核验。')
    if (!Number.isSafeInteger(w.turns) || w.turns <= 0) problem(w.id, '请输入正整数匝数。')
    if (
      w.terminals.length !== physical?.terminals.length ||
      w.terminals.some((t) => used.has(t) || !physical.terminals.includes(t)) ||
      new Set(w.terminals).size !== w.terminals.length
    )
      problem(w.id, '重复、悬空或不属于本绕组的引出端。', '核对端口归属并恢复原端序。')
    else if (
      w.terminals.length &&
      w.sign !== (w.terminals[0] === physical.terminals[0] ? physical.sign : -physical.sign)
    )
      problem(w.id, '匝向与端子极性冲突。', '同时换向并对调首末端，或恢复原绕向。')
    w.terminals.forEach((t) => used.add(t))
  }
  const all = [
    ...problems,
    ...(limited.field ? [] : validateField(m.kind, a)),
    ...(limited.electrical ? [] : validateElectrical(m.kind, a)),
    ...(limited.electrical ? [] : validateWires(m, a)),
  ]
  return all.filter(
    (item, i) =>
      all.findIndex(
        (d) => d.field === item.field && (item.field !== 'wires' || d.message === item.message),
      ) === i,
  )
}
export function discard(c: Case) {
  c.draft = copy(c.committed)
  c.baseRevision = c.revision
  c.draftId++
}
export function commit(m: Machine, c: Case, base?: number) {
  verify(c, base)
  const errors = diagnostics(m, c)
  if (errors.length) throw new Error(errors[0].message)
  if (!dirty(c)) return false
  c.committed = copy(c.draft)
  c.revision++
  discard(c)
  return true
}
