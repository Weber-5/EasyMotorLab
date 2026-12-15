import { computed, ref, onBeforeUnmount, onMounted, nextTick } from 'vue'
import { type Machine, type Selection, type Run, type ViewId, type Wire } from '../domain/types'
import {
  activate,
  edit,
  choosePart,
  shown,
  project,
  link,
  openReview,
  review,
  reviewedRun,
  ensureWritable,
  rewire,
  type SwitchPolicy,
  type Workspace,
} from '../domain/workspace'
import { machineKey, lookup } from '../domain/identity'
import { dirty, discard, commit, diagnostics } from '../domain/case'
import { inspect, preflight, acceptPack, packMachine, type Inspection } from '../domain/catalog'
import { suggestedRanges } from '../lab'
import type { FieldSequence, ScanSpec } from '../field'
import { latest, pending, prepare } from '../runtime/jobs'
import { workPool } from '../runtime/workers'
import { verifyKernels } from '../runtime/artifacts'
import { archiveField, fieldSelection, matchesFieldPlan } from '../field/history'
import { storageNotice, writeFile } from '../io/files'
import { projectStamp } from '../io/changes'
import { libraryImports, storeImport } from '../io/library'

type Panel =
  | 'info'
  | 'edit'
  | 'coils'
  | 'replace'
  | 'import'
  | 'jobs'
  | 'help'
  | 'settings'
  | 'switch'
  | 'export'
  | 'new'
  | 'migrate'
  | 'preset'
  | 'forget'
  | 'open'
  | 'licenses'
export function controller() {
  let pool = workPool()
  const work = ref<Workspace>(project())
  const panel = ref<Panel>()
  const check = ref<Inspection>()
  const target = ref<string>()
  const nextMachine = ref<Machine>()
  const hideSidebar = ref(false)
  const home = ref(true)
  const desktopMode = ref<'webgl' | 'ortho'>()
  const message = ref('')
  const danger = ref(false)
  const saved = ref('')
  const stamp = computed(() => projectStamp(work.value))
  const changed = computed(() => !work.value.readOnly && stamp.value !== saved.value)
  function markSaved(written: string) {
    saved.value = written
  }
  const health = ref<{ field: boolean; steady: boolean }>()
  const verifying = ref(false)
  async function checkKernels() {
    if (verifying.value) return
    verifying.value = true
    try {
      health.value = await verifyKernels()
      if (!health.value.field || !health.value.steady)
        notice('有计算模块未通过完整性检查。可查看既有记录，请在设置中检查详情。', true)
    } finally {
      verifying.value = false
    }
  }
  onMounted(checkKernels)
  let timeout: number
  function notice(text: string, alert = false) {
    message.value = text
    danger.value = alert
    window.clearTimeout(timeout)
    timeout = window.setTimeout(
      () => {
        message.value = ''
      },
      alert ? 8700 : 2200,
    )
  }
  function report(e: unknown) {
    notice(storageNotice(e), true)
  }
  function act(op: () => unknown) {
    try {
      return op()
    } catch (e) {
      report(e)
    }
  }
  const desk = computed(() => (work.value.active ? work.value.sessions[work.value.active] : undefined))
  const device = computed(() => desk.value?.machine)
  const history = computed(() => desk.value && reviewedRun(desk.value))
  const record = computed(() => desk.value && review(desk.value))
  const readOnly = computed(() => work.value.readOnly || !!desk.value?.readOnlyReason || !!history.value)
  const isDraft = computed(() => !!desk.value && !history.value && dirty(desk.value.c))
  const issues = computed(() => {
    const d = desk.value
    return d && !history.value ? diagnostics(d.machine, d.c) : []
  })
  const availability = computed(() => {
    const view = desk.value?.view
    if (!view || view === 'assembly' || history.value) return
    const name = view === 'field' ? 'field' : 'steady'
    if (health.value?.[name] === false)
      return {
        field: 'solver',
        code: 'DEP-' + name.toUpperCase(),
        message:
          (name === 'field' ? '静磁场' : '稳态') + '内核缺失或版本不匹配。请在设置中复查或用完整包修复。',
      }
  })
  const activeSteady = computed(() => {
    const d = desk.value
    if (!d) return
    if (history.value)
      return history.value.snapshot.analysis === 'steady' ? (history.value as Run) : undefined
    return latest(d.runs, d.c, 'steady')
  })
  const activeField = computed(() => {
    const d = desk.value
    if (!d) return
    if (history.value)
      return history.value.snapshot.analysis !== 'steady' ? (history.value as Run<FieldSequence>) : undefined
    return latest(d.runs, d.c, 'field')
  })
  const staleField = computed(
    () =>
      !!(
        desk.value &&
        activeField.value &&
        !history.value &&
        !matchesFieldPlan(activeField.value.snapshot, desk.value.states.field)
      ),
  )
  const current = computed(() => (desk.value?.view === 'field' ? activeField.value : activeSteady.value))
  const runs = computed(() =>
    Object.values(work.value.sessions)
      .flatMap((s) => s.runs)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
  )
  const pendingCount = computed(() => runs.value.filter(pending).length)
  const common = computed(() => {
    const d = desk.value!
    return {
      machine: d.machine,
      input: shown(d),
      selection: d.selection,
      linked: link(d),
      state: d.view === 'field' && history.value && d.reviewField ? d.reviewField : d.states[d.view],
      dirty: isDraft.value,
      readonly: readOnly.value,
      digits: work.value.digits,
      issues: availability.value ? [availability.value, ...issues.value] : issues.value,
    }
  })
  const alternatives = computed(() =>
    device.value
      ? work.value.library.filter((m) => {
          const current = device.value
          if (!current || m.family !== current.family || machineKey(m) === machineKey(current)) return false
          const checked = inspect(m)
          return !checked.errors.length && !Object.keys(checked.restricted).length
        })
      : [],
  )
  function openPage(view: ViewId, focus = true) {
    const d = desk.value
    if (!d) return
    d.view = view
    home.value = false
    if (focus)
      nextTick(() => document.querySelector<HTMLButtonElement>('[data-view="' + view + '"]')?.focus())
  }
  function enter(key: string, policy?: SwitchPolicy) {
    act(() => {
      const d = activate(work.value, key, policy)
      if (!d) {
        target.value = key
        panel.value = 'switch'
        return
      }
      panel.value = undefined
      home.value = false
      hideSidebar.value = false
      if (d.readOnlyReason) notice(d.readOnlyReason, true)
      nextTick(() =>
        document
          .querySelector<HTMLButtonElement>('[data-view="' + d.view + '"]')
          ?.focus({ preventScroll: true }),
      )
    })
  }
  function info(key?: string) {
    const m = key ? lookup(work.value.library, key) : device.value
    if (m) {
      check.value = inspect(m)
      panel.value = 'info'
    }
  }
  async function previewPack(file: File) {
    check.value = preflight(file.size <= 4 * 1024 ** 2 ? await file.text() : '', work.value.library)
    panel.value = 'import'
  }
  function confirmPack(policy?: SwitchPolicy) {
    try {
      const m = check.value?.machine
      if (!check.value || !m) return
      const next = acceptPack(check.value, work.value.library)
      const saved = storeImport(m)
      work.value.library = next
      enter(machineKey(m), policy)
      notice(saved ? '设备已加入本机设备库。' : '已在本次会话接入，设备库不可写。请保存项目后重试。', !saved)
    } catch (e) {
      report(e)
    }
  }
  async function exportPack() {
    if (!check.value?.machine) return
    const m = check.value.machine
    try {
      if (await writeFile('machine', m.id + '.emdevice.json', packMachine(m))) notice('已导出设备包。')
    } catch (e) {
      report(e)
    }
  }
  function select(value?: Selection) {
    if (desk.value) choosePart(desk.value, value)
  }
  function setValue(key: string, value: string | number, unit?: string, revision?: number) {
    const d = desk.value
    if (!d || readOnly.value) return
    act(() => {
      edit(d, key, value, unit, revision)
    })
  }
  function setWires(wires: Wire[]) {
    if (!desk.value || readOnly.value) return
    act(() => {
      rewire(desk.value!, wires)
    })
  }
  function run(scan?: ScanSpec, forLab = false) {
    const d = desk.value
    if (!d || readOnly.value) return
    act(() => {
      ensureWritable(d)
      const type = d.view === 'field' && !forLab ? (scan ? 'scan' : 'field') : 'steady'
      const reason = d.restrictions[type === 'steady' ? 'electrical' : 'field']
      if (reason) throw new Error(reason)
      if (health.value?.[type === 'steady' ? 'steady' : 'field'] === false)
        throw new Error('离线内核缺失，请在设置中重新检查。')
      const snapshot = prepare(d.machine, d.c, type, scan)
      if (type !== 'steady') {
        archiveField(d)
        d.states.field.frame = 0
        d.states.field.point = 0
      }
      pool.jobs.submit(d.runs, d.machine, snapshot)
    })
  }
  function submit() {
    const d = desk.value
    if (!d || readOnly.value) return
    act(() => {
      const changedSide = d.c.committed.params.supply !== d.c.draft.params.supply
      if (!commit(d.machine, d.c)) return
      if (changedSide) d.lab.ranges = suggestedRanges(d.machine, d.c.committed.params)
      panel.value = undefined
      if (d.lab.phase === 'running') run(undefined, true)
      notice('已提交工况 r' + d.c.revision + (changedSide ? ' · 供电侧与建议量程已更新' : ''))
    })
  }
  function resetDraft() {
    if (desk.value && !readOnly.value) {
      discard(desk.value.c)
      notice('已还原至工况 r' + desk.value.c.revision)
    }
  }
  function cancel(id: string) {
    act(() => pool.jobs.cancel(id))
  }
  function recall(id?: string) {
    if (!desk.value) return
    act(() => openReview(desk.value!, id))
  }
  function replay(key: string, id: string) {
    const d = work.value.sessions[key]
    const run = d?.runs.find((v) => v.id === id)
    if (!run || pending(run)) return
    if (work.value.active !== key) enter(key, 'keep')
    openReview(d, id, 'run')
    openPage(run.snapshot.analysis === 'steady' ? 'electrical' : 'field')
    panel.value = undefined
  }
  function useProject(next: Workspace) {
    pool.dispose()
    pool = workPool()
    work.value = next
    home.value = !next.active
    hideSidebar.value = false
    markSaved(stamp.value)
    panel.value = undefined
    if (next.warnings.length) notice(next.warnings[0], true)
  }
  function fresh() {
    const next = project()
    next.warnings.push(...libraryImports(next))
    useProject(next)
  }
  async function samples() {
    const d = desk.value,
      r = activeField.value
    if (!d || !r || r.status !== 'success') return
    try {
      const { fieldReport, fieldCSV } = await import('../reports')
      if (staleField.value) throw new Error('扫描方案已变化。请重新计算或回看原运行。')
      const inspection = fieldSelection(d, r.id)
      const frame = Number(inspection.frame ?? 0)
      const original = fieldReport(d, r.id, frame, inspection.path)
      if (await writeFile('samples', 'field-' + (frame + 1) + '.csv', fieldCSV(original)))
        notice('已导出原始路径采样。')
    } catch (e) {
      report(e)
    }
  }
  function dispose() {
    pool.dispose()
    // In case the OS rejects destruction the still-open window can submit again.
    pool = workPool()
  }
  onBeforeUnmount(() => {
    pool.dispose()
    window.clearTimeout(timeout)
  })
  fresh()
  return {
    work,
    panel,
    check,
    target,
    nextMachine,
    hideSidebar,
    home,
    desktopMode,
    message,
    danger,
    changed,
    stamp,
    markSaved,
    dispose,
    desk,
    device,
    history,
    record,
    readOnly,
    isDraft,
    issues,
    health,
    verifying,
    checkKernels,
    availability,
    activeSteady,
    activeField,
    staleField,
    current,
    runs,
    pendingCount,
    common,
    alternatives,
    openPage,
    enter,
    info,
    previewPack,
    confirmPack,
    exportPack,
    select,
    setValue,
    setWires,
    run,
    submit,
    resetDraft,
    cancel,
    recall,
    replay,
    useProject,
    fresh,
    samples,
    notice,
    report,
  }
}
