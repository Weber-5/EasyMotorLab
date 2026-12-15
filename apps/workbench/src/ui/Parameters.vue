<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, LockKeyhole, PencilRuler, RotateCcw, SlidersHorizontal, TriangleAlert } from '@lucide/vue'
import { changedKeys } from '../domain/case'
import { applies } from '../domain/links'
import { renderNumber, unitOptions } from '../domain/units'
import { shown, type Desk } from '../domain/workspace'
import type { Diagnostic, ParamSpec } from '../domain/types'
import { labLocked, labTask } from '../lab'

const props = defineProps<{ desk: Desk; issues: Diagnostic[]; readonly: boolean; full?: boolean }>()
const emit = defineEmits<{
  edit: [key: string, value: string, unit: string, revision: number]
  inspect: []
  commit: []
  discard: []
  windings: []
}>()
const input = computed(() => shown(props.desk))
const raw = ref<Record<string, string>>({})
const p = computed(() => input.value.params)
const groups = {
  operation: '运行工况',
  model: '等效模型',
  source: '独立场激励',
  geometry: '几何尺寸',
  material: '材料',
  mesh: '求解精度',
} as const
const selected = computed(() =>
  props.full
    ? Object.keys(groups)
    : props.desk.view === 'field'
      ? ['source', 'mesh', 'geometry', 'material']
      : ['operation', 'model'],
)
const dirty = computed(() => !props.readonly && changedKeys(props.desk.c).length > 0)
const expanded = (name: string) => props.full || name === 'source' || name === 'operation' || name === 'mesh'
const changed = computed(() => new Set(changedKeys(props.desk.c)))
const rows = computed(() =>
  selected.value
    .map((key) => {
      const entries = props.desk.machine.fields.filter(
        (f) => f.group === key && (applies(f.when, p.value) || props.issues.some((e) => e.field === f.key)),
      )
      if (props.desk.view === 'lab' && !props.full) {
        const variable = labTask(props.desk.machine).variable
        entries.sort((a, b) => Number(b.key === variable) - Number(a.key === variable))
      }
      return { key, label: groups[key as keyof typeof groups], entries }
    })
    .filter((g) => g.entries.length),
)
function locked(f: ParamSpec) {
  return (
    props.readonly ||
    f.readonly ||
    !(f.key in props.desk.machine.defaults) ||
    labLocked(props.desk.lab, f.key)
  )
}
const unit = (f: ParamSpec) => props.desk.units[f.key] ?? f.unit
const problem = (f: ParamSpec) => props.issues.find((d) => d.field === f.key)
function value(f: ParamSpec) {
  if (Object.hasOwn(raw.value, f.key)) return raw.value[f.key]
  const v = p.value[f.key]
  return typeof v === 'number' ? renderNumber(v, f.unit, unit(f)) : (v ?? '')
}
function edit(f: ParamSpec, ev: Event) {
  const text = (ev.target as HTMLInputElement).value
  if (!f.options) raw.value[f.key] = text
  emit('edit', f.key, text, unit(f), props.desk.c.revision)
}
function revertField(f: ParamSpec) {
  delete raw.value[f.key]
  emit('edit', f.key, String(props.desk.c.committed.params[f.key]), f.unit, props.desk.c.revision)
}
function nudge(f: ParamSpec, sign: number) {
  const v = p.value[f.key]
  if (typeof v !== 'number' || locked(f)) return
  delete raw.value[f.key]
  emit(
    'edit',
    f.key,
    String(Number((v + (f.step || 1) * sign).toPrecision(14))),
    f.unit,
    props.desk.c.revision,
  )
}
function reveal() {
  const key = props.issues[0]?.field
  const el = [...document.querySelectorAll<HTMLElement>('[data-param]')].find(
    (e) => e.dataset.param === key && (!props.full || !!e.closest('dialog')),
  )
  if (!el) return
  const parent = el.closest('details')
  if (parent) parent.open = true
  el.focus()
}
</script>

<template>
  <section class="parameters" :class="{ full }">
    <div v-if="!full" class="parameter-heading">
      <h3><SlidersHorizontal :size="16" /> {{ desk.view === 'field' ? '截面参数' : '工况参数' }}</h3>
      <button class="quiet" @click="emit('inspect')"><PencilRuler :size="15" /> 全部参数</button>
    </div>
    <div v-if="dirty && !full" class="changes">
      <div class="draft-label">草稿 {{ desk.c.draftId }} · {{ changed.size }} 项修改，结果待更新</div>
      <div v-if="issues.length" role="alert">
        <button class="editor-error quiet" @click="reveal">
          <TriangleAlert :size="15" />{{ issues[0].message }}
        </button>
      </div>
      <div class="commit-row">
        <button class="primary" :disabled="!!issues.length" @click="emit('commit')">
          <Check :size="15" />{{ desk.lab.phase === 'running' ? '提交并重算' : '提交修改' }}
        </button>
        <button @click="emit('discard')"><RotateCcw :size="14" /> 放弃</button>
      </div>
    </div>
    <div class="groups">
      <details v-for="g in rows" :key="g.key" :open="expanded(g.key)">
        <summary>
          {{ g.label }}
          <span v-if="g.entries.some((f) => changed.has(f.key)) && !readonly" class="mark">已修改</span>
        </summary>
        <div
          v-for="f of g.entries"
          :key="f.key"
          class="field"
          :class="{ modified: changed.has(f.key) && !readonly }"
        >
          <div class="pair">
            <label :for="(full ? 'all-' : 'input-') + f.key" :title="f.note">
              <LockKeyhole v-if="locked(f) && !readonly" :size="12" />{{ f.label }}
            </label>
            <select
              v-if="f.options"
              :id="(full ? 'all-' : 'input-') + f.key"
              :aria-label="f.label"
              :data-param="f.key"
              :value="value(f)"
              :disabled="locked(f)"
              :aria-invalid="!!problem(f)"
              @change="edit(f, $event)"
            >
              <option v-for="o of f.options" :value="o.value" :disabled="!!o.disabled" :key="o.value">
                {{ o.label }}{{ o.disabled ? ' · ' + o.disabled : '' }}
              </option>
            </select>
            <div v-else class="measure">
              <input
                :id="(full ? 'all-' : 'input-') + f.key"
                :data-param="f.key"
                :aria-label="f.label"
                inputmode="decimal"
                :value="value(f)"
                :disabled="locked(f)"
                :aria-invalid="!!problem(f)"
                maxlength="48"
                :aria-description="f.note"
                @input="edit(f, $event)"
                @blur="delete raw[f.key]"
                @keydown.up.prevent="nudge(f, 1)"
                @keydown.down.prevent="nudge(f, -1)"
              />
              <select
                v-if="unitOptions(f.unit).length > 1"
                class="unit"
                :value="unit(f)"
                :aria-label="f.label + '显示单位'"
                :disabled="typeof p[f.key] !== 'number'"
                @change="desk.units[f.key] = ($event.target as HTMLSelectElement).value"
              >
                <option v-for="u of unitOptions(f.unit)" :key="u">{{ u }}</option>
              </select>
              <span v-else>{{ f.unit === '1' ? '' : f.unit }}</span>
            </div>
          </div>
          <p v-if="problem(f)" role="alert" class="editor-error">
            {{ problem(f)!.message }} {{ problem(f)!.remedy }}
          </p>
          <p v-else-if="changed.has(f.key) && !readonly" class="old">
            原值 {{ desk.c.committed.params[f.key] }} {{ f.unit }}
          </p>
          <p v-if="full && f.note" class="annotation">{{ f.note }}</p>
          <div v-if="problem(f) && !applies(f.when, p)" class="inactive-error">
            当前模式不使用此项，先前的无效输入仍在草稿中。
            <button :disabled="locked(f)" @click="revertField(f)">恢复{{ f.label }}原值</button>
          </div>
        </div>
      </details>
    </div>
    <button v-if="!full" class="coils" aria-label="绕组与总成" @click="emit('windings')">
      绕组与总成 <span>{{ input.windings.length }} 组</span>
    </button>
  </section>
</template>

<style scoped>
.parameters {
  padding: 0 14px 14px;
  background: white;
}
.inactive-error {
  font-size: 12px;
  color: var(--muted);
  margin: 6px 0;
}
.inactive-error button {
  font-size: 12px;
  color: var(--blue);
  min-height: 28px;
}
.parameter-heading,
.parameter-heading h3,
.commit-row,
.pair,
.measure,
.coils,
.editor-error {
  display: flex;
  align-items: center;
  gap: 6px;
}
.parameter-heading {
  padding: 10px 0 6px;
  justify-content: space-between;
}
.parameter-heading button {
  font-size: 13px;
  color: var(--blue);
  padding: 4px;
}
.changes {
  position: sticky;
  top: 0;
  z-index: 2;
  margin: 0 -5px 8px;
  padding: 9px;
  border: 1px solid #f0d19a;
  border-radius: 8px;
  background: #fffbec;
}
.draft-label,
.mark,
.old {
  color: var(--accent);
  font-size: 12px;
}
.commit-row {
  margin-top: 7px;
}
.commit-row button {
  font-size: 13px;
  flex: 1;
}
details {
  border-top: 1px solid #e3eaf4;
  padding: 9px 0;
}
summary {
  font-weight: 600;
  line-height: 24px;
}
.mark {
  margin-left: 6px;
}
.field {
  margin-top: 9px;
}
.pair {
  justify-content: space-between;
}
.pair label {
  font-size: 13px;
  line-height: 1.35;
  min-width: 0;
  overflow-wrap: anywhere;
  display: flex;
  align-items: center;
  gap: 3px;
}
.pair label svg {
  color: var(--muted);
  flex-shrink: 0;
}
.pair > select,
.measure {
  width: 54%;
  flex: none;
}
.pair > select {
  font-size: 13px;
  padding: 4px;
}
.measure input {
  min-width: 0;
  flex: 1;
  text-align: right;
  padding: 4px 7px;
}
.measure .unit,
.measure span {
  width: 54px;
  flex: none;
  color: var(--muted);
  font-size: 12px;
  padding: 2px 0;
}
.measure .unit {
  background: #f6f8fc;
  border-color: var(--line);
  cursor: pointer;
}
.modified input:not([aria-invalid='true']),
.modified select:not(.unit) {
  background: #fff9ec;
  border-color: #d59b32;
}
.editor-error,
.old,
.annotation {
  font-size: 12px;
  line-height: 1.5;
  margin-top: 4px;
}
.editor-error {
  color: var(--danger);
  align-items: flex-start;
  padding: 0;
  text-align: left;
  min-height: 0;
}
.editor-error svg {
  flex: none;
  margin-top: 2px;
}
.annotation {
  color: var(--muted);
}
.old {
  text-align: right;
}
.coils {
  justify-content: space-between;
  width: 100%;
  color: var(--blue);
  margin-top: 5px;
}
.coils span {
  color: var(--muted);
  font-size: 12px;
}
.full {
  padding: 0;
}
.full .groups {
  columns: 2;
  column-gap: 32px;
}
.full details {
  break-inside: avoid;
}
.full .field {
  margin-top: 12px;
}
.full .pair label {
  font-size: 14px;
}
.full .measure .unit,
.full .measure span {
  width: 70px;
}
@media (max-width: 950px) {
  .full .groups {
    columns: 1;
  }
}
</style>
