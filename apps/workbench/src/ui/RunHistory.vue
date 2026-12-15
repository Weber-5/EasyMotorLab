<script setup lang="ts">
import { computed, ref, onBeforeUnmount } from 'vue'
import { ArrowLeftRight, Eye, Square, History } from '@lucide/vue'
import type { Workspace } from '../domain/workspace'
import type { LabRun } from '../runtime/jobs'
import { analyses, compare, pending, runLabels } from '../runtime/jobs'
import { machineKey } from '../domain/identity'
import { quantities } from '../electrical'

const props = defineProps<{ work: Workspace; runs: LabRun[] }>()
const emit = defineEmits<{ cancel: [id: string]; replay: [key: string, id: string] }>()
const ids = ref([props.runs[0]?.id, props.runs[1]?.id])
const pair = computed(() => ids.value.map((id) => props.runs.find((r) => r.id === id)))
const info = computed(() =>
  pair.value[0] && pair.value[1] ? compare(pair.value[0].snapshot, pair.value[1].snapshot) : undefined,
)
const workKey = (run: LabRun) =>
  machineKey({ id: run.snapshot.machineId, revision: run.snapshot.machineRevision })
const device = (run: LabRun) => props.work.sessions[workKey(run)]?.machine
const when = (time: string) => new Date(time).toLocaleString('zh-CN', { hour12: false })
const now = ref(Date.now())
const timer = window.setInterval(() => {
  now.value = Date.now()
}, 500)
onBeforeUnmount(() => window.clearInterval(timer))
const elapsed = (run: LabRun) =>
  Math.max(
    0,
    ((run.endedAt ? Date.parse(run.endedAt) : now.value) - Date.parse(run.startedAt)) / 1000,
  ).toFixed(2)
const label = (r: LabRun) =>
  [
    device(r)?.name ?? r.snapshot.machineId,
    r.snapshot.caseName + ' · r' + r.snapshot.revision,
    analyses[r.snapshot.analysis],
    r.id.slice(0, 8),
  ].join(' / ')
const aliases: Record<string, string> = {
  machineId: '设备标识',
  machineRevision: '设备版本',
  definitionHash: '设备定义摘要',
  analysis: '分析类型',
  model: '计算模型',
  boundary: '边界',
  scan: '角度序列',
  wires: '接线节点',
  windings: '绕组',
}
function fieldName(key: string) {
  const field = pair.value.flatMap((r) => (r ? (device(r)?.fields ?? []) : [])).find((f) => f.key === key)
  return field ? [field.label, field.unit].join(' ') : (aliases[key] ?? key)
}
function raw(x: unknown) {
  return x === undefined ? '不适用' : typeof x === 'object' ? JSON.stringify(x) : String(x)
}
function readouts(run: LabRun) {
  if (!run.result) return []
  if ('frames' in run.result)
    return run.result.frames.map((f, i) => [
      '帧 ' + (i + 1) + ' ' + (f.angleDeg != null ? f.angleDeg + '°' : '固定截面'),
      f.tags.length + ' 单元，残差 ' + f.residual.toExponential(3),
    ])
  const m = device(run)
  if (!m) return []
  const q = quantities(m.kind)
  return Object.entries(run.result.values).map(([key, v]) => [
    q[key]?.label ?? key,
    v.toFixed(props.work.digits) + ' ' + (q[key]?.unit ?? ''),
    q[key]?.direction ?? '',
  ])
}
</script>
<template>
  <section v-if="!runs.length" class="empty">
    <History :size="32" /><strong>暂无计算</strong>
    <p>在磁场页计算给定电流的截面，或在电路页计算稳态工作点。</p>
  </section>
  <template v-else>
    <section class="ledger">
      <article v-for="r in runs" :key="r.id" :data-run="r.id" :data-status="r.status">
        <div>
          <b>{{ label(r) }}</b>
          <p>{{ when(r.startedAt) }} · {{ r.snapshot.model }} · {{ elapsed(r) }} s</p>
          <p class="error" v-if="r.error" role="alert">
            {{ r.error.code }} · {{ r.error.field }} · {{ r.error.message }} {{ r.error.remedy }}
          </p>
        </div>
        <div>
          <strong>{{ runLabels[r.status] }}</strong>
          <p v-if="r.progress && pending(r)">
            {{ r.progress.stage }} {{ r.progress.total ? r.progress.done + ' / ' + r.progress.total : '' }}
          </p>
        </div>
        <button v-if="pending(r)" :disabled="r.status === 'cancelling'" @click="emit('cancel', r.id)">
          <Square :size="12" />取消本次
        </button>
        <button v-else @click="emit('replay', workKey(r), r.id)"><Eye :size="15" /> 回看</button>
      </article>
    </section>
    <h3><ArrowLeftRight :size="17" /> 运行对照</h3>
    <div class="columns">
      <section v-for="(r, i) of pair" :key="i">
        <select :aria-label="i ? '右侧运行' : '左侧运行'" v-model="ids[i]">
          <option :value="undefined">选择另一项运行</option>
          <option v-for="run of runs" :key="run.id" :value="run.id">{{ label(run) }}</option>
        </select>
        <template v-if="r">
          <p>{{ when(r.startedAt) }} · {{ r.snapshot.model }} · {{ runLabels[r.status] }}</p>
          <p>设备 {{ workKey(r) }} · 工况 r{{ r.snapshot.revision }}</p>
          <p v-if="r.snapshot.analysis === 'steady'">
            教学稳态 · 电流流入为正。{{
              device(r)?.family === 'dc' ? '电枢输入与励磁分列。' : '每相有效值，吸收无功为正。'
            }}
          </p>
          <p v-else>
            独立给定电流场 · 外边界 Az = 0 · 网格 ×{{ r.snapshot.input.params.refinement }} · 单元原始值
          </p>
          <p v-if="r.result && 'values' in r.result && r.result.values.field != null">
            励磁 {{ r.result.values.field }} A · {{ device(r)?.family === 'dc' ? '电枢' : '定子相' }}电流
            {{ r.result.values.current.toFixed(work.digits) }} A
          </p>
          <p v-if="r.snapshot.analysis !== 'steady' && r.snapshot.input.params.sourceA != null">
            定子瞬时电流
            {{
              [
                r.snapshot.input.params.sourceA,
                r.snapshot.input.params.sourceB,
                r.snapshot.input.params.sourceC,
              ].join(' / ')
            }}
            A
          </p>
          <details>
            <summary>原始输入与摘要</summary>
            <code>SHA-256 {{ r.snapshot.digest }}</code>
            <pre>{{ JSON.stringify(r.snapshot.input, null, 2) }}</pre>
          </details>
          <details v-if="r.result">
            <summary>读数与参考方向</summary>
            <p v-for="row of readouts(r)" :key="row[0]">{{ row.join(' · ') }}</p>
          </details>
        </template>
      </section>
    </div>
    <p v-if="info" class="summary">
      {{
        !info.confirmed
          ? '输入或版本信息不完整，无法确认结果身份。'
          : info.match
            ? '物理输入、设备与模型一致，每次运行和测量仍独立编号。'
            : '输入或分析条件不同。仅供对照，不合并为一条测量。'
      }}
    </p>
    <div v-if="info?.differences.length" class="diff">
      <table>
        <thead>
          <tr>
            <th>差异项</th>
            <th>左侧</th>
            <th>右侧</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="d in info.differences" :key="d.key">
            <th>{{ fieldName(d.key) }}</th>
            <td v-for="(v, i) of [d.left, d.right]" :key="i">
              <details v-if="raw(v).length > 75">
                <summary>展开内容</summary>
                {{ raw(v) }}
              </details>
              <template v-else>{{ raw(v) }}</template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p class="scope">
      独立静磁场和稳态使用不同的源项与假设。所有内置读数均为教学计算，不提供台架测量不确定度。
    </p>
  </template>
</template>
<style scoped>
.empty {
  display: grid;
  justify-items: center;
  gap: 12px;
  padding: 30px;
}
.ledger,
.diff {
  max-height: 215px;
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: 8px;
  font-size: 13px;
}
article {
  display: grid;
  grid-template-columns: 1fr minmax(82px, auto) 96px;
  gap: 12px;
  padding: 10px 12px;
  align-items: center;
}
article + article {
  border-top: 1px solid var(--line);
}
article p,
.columns p,
.scope {
  font-size: 13px;
  color: var(--muted);
  margin: 4px 0;
}
article strong {
  color: var(--blue);
}
article .error {
  color: var(--danger);
}
h3 {
  display: flex;
  gap: 9px;
  align-items: center;
  margin: 20px 0 8px;
}
.columns {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.columns section {
  border-radius: 10px;
  padding: 12px;
  background: #f4f7fc;
  overflow-wrap: anywhere;
}
select {
  width: 100%;
  margin-bottom: 6px;
}
details {
  font-size: 13px;
  max-height: 220px;
  overflow: auto;
  margin-top: 5px;
}
summary {
  color: var(--blue);
}
pre {
  white-space: pre-wrap;
  word-break: break-all;
}
.summary {
  font-size: 13px;
  color: var(--accent);
  padding: 9px 3px;
}
table {
  table-layout: fixed;
  width: 100%;
  border-collapse: collapse;
}
th,
td {
  overflow-wrap: anywhere;
  text-align: left;
  padding: 6px 12px;
  border-bottom: 1px solid var(--line);
}
th {
  background: var(--soft);
}
.scope {
  margin-top: 12px;
}
</style>
