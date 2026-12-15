import type { Input, Machine, Selection, ViewId, Wire } from './types'
import { builtins, inspect } from './catalog'
import { change, createCase, dirty, discard, patchWires, type Case } from './case'
import { lookup, machineKey } from './identity'
import { resolveSelection } from './links'
import { createLab, invalidateLab, labLocked, type LabState } from '../lab'
import type { LabRun } from '../runtime/jobs'
import { fieldSelection, type FieldSelection } from '../field/history'

export type ViewState = Record<ViewId, Record<string, unknown>>
export interface Desk {
  machine: Machine
  c: Case
  view: ViewId
  selection?: Selection
  states: ViewState
  units: Record<string, string>
  lab: LabState
  runs: LabRun[]
  reviewId?: string
  reviewRunId?: string
  returnSelection?: Selection
  archivedPaths?: Record<string, FieldSelection>
  reviewField?: Record<string, unknown>
  restrictions: Partial<Record<ViewId, string>>
  readOnlyReason?: string
}
export interface Workspace {
  library: Machine[]
  active?: string
  sessions: Record<string, Desk>
  digits: number
  fallback: boolean
  warnings: string[]
  readOnly: boolean
}
export function project(library = builtins()): Workspace {
  return { library, sessions: {}, digits: 3, fallback: false, warnings: [], readOnly: false }
}
export function available(w: Workspace) {
  return w.library.map((item) => ({ key: machineKey(item), machine: item }))
}
export function openDesk(machine: Machine): Desk {
  const check = inspect(machine)
  if (check.errors.length) throw new Error(check.errors[0].field + ' · ' + check.errors[0].message)
  return {
    machine,
    c: createCase(machine),
    view: 'assembly',
    states: { assembly: {}, field: {}, electrical: {}, lab: {} },
    units: {},
    lab: createLab(machine),
    runs: [],
    restrictions: check.restricted,
  }
}
export type SwitchPolicy = 'keep' | 'discard'
export function activate(w: Workspace, key: string, policy?: SwitchPolicy): Desk | undefined {
  const device = lookup(w.library, key)
  if (!device) throw new Error('设备引用失效，请返回设备库重新选择。')
  const old = w.active ? w.sessions[w.active] : undefined
  if (old && w.active !== key && dirty(old.c) && !policy) return
  const target = w.sessions[key] ?? openDesk(device)
  if (old && w.active !== key) {
    if (policy === 'discard') discard(old.c)
    invalidateLab(old.lab)
  }
  w.sessions[key] = target
  w.active = key
  return target
}
export const review = (desk: Desk) => desk.lab.records.find((r) => r.id === desk.reviewId)
export const reviewedRun = (desk: Desk): LabRun | undefined =>
  review(desk)?.run ?? desk.runs.find((r) => r.id === desk.reviewRunId)
export const shown = (desk: Desk): Input => reviewedRun(desk)?.snapshot.input ?? desk.c.draft
export const reviewing = (desk: Desk) => !!(desk.reviewId || desk.reviewRunId)
export function ensureWritable(desk: Desk) {
  if (desk.readOnlyReason || reviewing(desk))
    throw new Error(desk.readOnlyReason ?? '正在回看历史，退出回看后再编辑。')
}
export function edit(desk: Desk, key: string, raw: string | number, unit?: string, base?: number) {
  ensureWritable(desk)
  if (labLocked(desk.lab, key)) throw new Error('本次实验已锁定此项，请先回到仪表与任务重新配置。')
  change(desk.machine, desk.c, key, raw, unit, base)
}
export function rewire(desk: Desk, wires: Wire[]) {
  ensureWritable(desk)
  invalidateLab(desk.lab)
  patchWires(desk.c, wires)
}
export function choosePart(desk: Desk, s?: Selection) {
  desk.selection = s
}
export function link(desk: Desk) {
  const input = shown(desk)
  return resolveSelection(desk.machine, input.params, desk.selection, input.windings)
}
export function openReview(desk: Desk, id?: string, mode: 'record' | 'run' = 'record') {
  if (!id) {
    if (reviewing(desk)) desk.selection = desk.returnSelection
    delete desk.reviewId
    delete desk.reviewRunId
    delete desk.returnSelection
    delete desk.reviewField
    return
  }
  const row = mode === 'record' ? desk.lab.records.find((r) => r.id === id) : undefined
  const run = mode === 'record' ? row?.run : desk.runs.find((r) => r.id === id)
  if (
    !run ||
    run.snapshot.machineId !== desk.machine.id ||
    run.snapshot.machineRevision !== desk.machine.revision
  )
    throw new Error('记录与当前设备不匹配，无法回看。')
  if (!reviewing(desk)) desk.returnSelection = desk.selection
  const previous = fieldSelection(desk, run.id)
  desk.reviewField = JSON.parse(
    JSON.stringify({
      frame: previous.frame ?? 0,
      point: previous.point ?? 0,
      path: previous.path,
      scanning: run.snapshot.analysis === 'scan',
      scan: run.snapshot.scan,
      layers: desk.states.field.layers,
      scaleLocked: desk.states.field.scaleLocked,
    }),
  )
  desk.reviewId = row?.id
  desk.reviewRunId = mode === 'run' ? run.id : undefined
  const supply = run.snapshot.input.params.supply
  desk.selection = supply
    ? { kind: 'winding', id: 'winding.' + supply }
    : { kind: 'quantity', id: run.snapshot.input.params.field !== undefined ? 'field' : 'current' }
}
