<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Download, FileJson, FileSpreadsheet, Magnet, NotebookPen, ShieldCheck } from '@lucide/vue'
import type { Desk } from '../domain/workspace'
import { fieldSelection } from '../field/history'
import { labTask } from '../lab'
import { reading } from '../lab/series'
import { quantities } from '../electrical'
import { writeFile, storageNotice } from '../io/files'
import { fieldRuns, fieldReport, fieldCSV, recordGroups, steadyReport, steadyCSV } from './index'

const props = defineProps<{ desk: Desk; digits: number }>()
const emit = defineEmits<{ close: [] }>()
const desk = props.desk
const rows = computed(() => desk.lab.records)
const task = labTask(desk.machine)
const q = quantities(desk.machine.kind)
const groups = computed(() => recordGroups(desk))
const fieldChoices = computed(() => fieldRuns(desk).slice().reverse())
const reviewed = fieldChoices.value.find((r) => r.id === desk.reviewRunId)
const firstField = reviewed ?? fieldChoices.value[0]
const source = ref<'steady' | 'field'>(
  firstField && (reviewed || desk.view === 'field' || !rows.value.length) ? 'field' : 'steady',
)
const format = ref<'csv' | 'json'>('csv')
const scope = ref<'all' | 'group' | 'picked'>(desk.reviewId ? 'picked' : 'all')
const picked = ref<string[]>(desk.reviewId ? [desk.reviewId] : [])
const group = ref(1)
const notes = ref(false)
const saving = ref(false)
const feedback = ref('')
const failed = ref(false)
const selectedIds = computed(() =>
  scope.value === 'all'
    ? undefined
    : scope.value === 'picked'
      ? picked.value
      : (groups.value[group.value - 1]?.ids ?? []),
)
const fieldId = ref(firstField?.id)
const selectedRun = computed(() => fieldChoices.value.find((r) => r.id === fieldId.value))
const frames = computed(() => selectedRun.value?.result?.frames ?? [])
const archived = computed(() => (fieldId.value ? fieldSelection(desk, fieldId.value) : {}))
const index = Number(archived.value.frame)
const frame = ref(frames.value[index] ? index : 0)
const path = computed(() => archived.value.path)
const usePath = ref(Boolean(path.value))
watch(fieldId, () => {
  frame.value = archived.value.frame ?? 0
  usePath.value = Boolean(path.value)
})
watch([source, format, scope, group, picked, notes, fieldId, frame, usePath], () => {
  failed.value = false
  feedback.value = ''
})
watch([source, format, scope, group], () => {
  notes.value = false
})

const preview = computed(() => {
  try {
    if (source.value === 'field') {
      if (!selectedRun.value) return { error: '暂无成功的磁场运行。请先在磁场页计算静磁场或角度扫描。' }
      const r = fieldReport(desk, selectedRun.value.id, frame.value, usePath.value ? path.value : null)
      const count = r.samples.length
      return {
        count,
        invalid: r.samples.filter((s) => s.value === null).length,
        historical: r.historical,
        name: 'EasyMotorLab-' + r.machine.kind + '-field-' + r.frameIndex + '.' + format.value,
        fileKind: format.value === 'csv' ? ('samples' as const) : ('field' as const),
        content: format.value === 'csv' ? fieldCSV(r) : JSON.stringify(r, null, 2),
        summary:
          (r.path.kind === 'circle' ? '圆周' : '折线') +
          ' · ' +
          r.path.component +
          ' · ' +
          r.mesh.triangles +
          ' 个单元 · ' +
          r.solver,
      }
    }
    if (!rows.value.length) return { error: '还没有实验采样。请在实验台记录有效测点或保留无效尝试。' }
    if (selectedIds.value?.length === 0) return { error: '请勾选需要导出的记录。' }
    const r = steadyReport(desk, selectedIds.value)
    const include = notes.value && format.value === 'csv'
    return {
      count: r.records.length,
      invalid: r.records.filter((row) => !row.valid).length,
      historical: r.records.some((row) => row.historical),
      summary: task.name + ' · ' + new Set(r.records.map((row) => row.group)).size + ' 组固定条件',
      name: 'EasyMotorLab-' + r.machine.kind + '-steady.' + format.value,
      fileKind: format.value === 'csv' ? ('table' as const) : ('data' as const),
      content:
        format.value === 'csv'
          ? steadyCSV(r, include ? new Map(rows.value.map((row) => [row.sequence, row.note])) : undefined)
          : JSON.stringify(r, null, 2),
    }
  } catch (error) {
    return { error: storageNotice(error) }
  }
})
const excerpt = computed(() => {
  const text = preview.value.content ?? ''
  return text.length > 4800 ? text.slice(0, 4800) + '\n… 预览已截短，导出文件保留全部内容。' : text
})
function read(row: (typeof rows.value)[number], key: string) {
  const x = reading(row, key)
  return x === undefined ? '—' : x.toFixed(props.digits) + ' ' + (q[key].unit === '1' ? '' : q[key].unit)
}
async function save() {
  const output = preview.value
  if (saving.value || !output.content || !output.fileKind) return
  failed.value = false
  feedback.value = ''
  saving.value = true
  try {
    if (await writeFile(output.fileKind, output.name, output.content)) {
      feedback.value = '已导出 ' + output.count + ' 条。'
    } else feedback.value = '已取消保存，导出范围已保留。'
  } catch (error) {
    feedback.value = storageNotice(error) + ' 选择其他保存位置后可重试。'
    failed.value = true
  } finally {
    saving.value = false
  }
}
</script>
<template>
  <div class="report">
    <div class="bar">
      <button
        :class="{ active: source === 'steady' }"
        :aria-pressed="source === 'steady'"
        @click="source = 'steady'"
      >
        <NotebookPen :size="16" />实验记录 · {{ rows.length }}
      </button>
      <button
        :class="{ active: source === 'field' }"
        :aria-pressed="source === 'field'"
        @click="source = 'field'"
      >
        <Magnet :size="16" />独立磁场 · {{ fieldChoices.length }}
      </button>
      <span class="spacer"></span>
      <button :class="{ active: format === 'csv' }" :aria-pressed="format === 'csv'" @click="format = 'csv'">
        <FileSpreadsheet :size="16" /> CSV
      </button>
      <button
        :class="{ active: format === 'json' }"
        :aria-pressed="format === 'json'"
        @click="format = 'json'"
      >
        <FileJson :size="16" /> JSON
      </button>
    </div>
    <div v-if="source === 'steady' && rows.length" class="options">
      <label
        >导出范围
        <select v-model="scope" aria-label="导出范围">
          <option value="all">本设备全部记录</option>
          <option value="group">按固定条件分组</option>
          <option value="picked">手动选择记录</option>
        </select>
      </label>
      <label v-if="scope === 'group'"
        >条件组
        <select v-model="group" aria-label="条件组">
          <option v-for="g in groups" :key="g.group" :value="g.group">
            第 {{ g.group }} 组 · {{ g.ids.length }} 条
          </option>
        </select>
      </label>
      <div v-if="scope === 'picked'" class="choices">
        <table>
          <thead>
            <tr>
              <th>选取</th>
              <th>序号</th>
              <th>时间</th>
              <th>{{ q[task.variable].label }}</th>
              <th>{{ q[task.dependent].label }}</th>
              <th>质量</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in rows" :key="row.id">
              <td>
                <input
                  type="checkbox"
                  v-model="picked"
                  :value="row.id"
                  :aria-label="'选取第 ' + row.sequence + ' 条记录'"
                />
              </td>
              <td>{{ row.sequence }}</td>
              <td>{{ row.time }}</td>
              <td>{{ read(row, task.variable) }}</td>
              <td>{{ read(row, task.dependent) }}</td>
              <td :class="{ bad: !row.valid }">{{ row.valid ? '有效' : '无效' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <label v-if="format === 'csv'" class="opt-in">
        <input type="checkbox" v-model="notes" />我已检查隐私，确认附上原始备注
      </label>
    </div>
    <div v-if="source === 'field' && fieldChoices.length" class="options">
      <label
        >历史运行
        <select v-model="fieldId" aria-label="选择历史场解">
          <option v-for="r in fieldChoices" :key="r.id" :value="r.id">
            {{ r.snapshot.analysis === 'field' ? '静磁' : '角度扫描' }} · 修订 {{ r.snapshot.revision }} ·
            {{ r.startedAt }}
          </option>
        </select>
      </label>
      <label
        >帧
        <select v-model="frame" aria-label="磁场帧">
          <option v-for="(f, i) in frames" :key="i" :value="i">
            {{ i + 1 }} / {{ frames.length }} {{ f.angleDeg != null ? ' · ' + f.angleDeg + '°' : '' }}
          </option>
        </select>
      </label>
      <label v-if="path"><input type="checkbox" v-model="usePath" />使用本次运行保存的路径</label>
    </div>
    <div class="privacy">
      <ShieldCheck :size="18" />
      <span v-if="source === 'field'">仅导出这一帧的独立激励、路径和原始采样。不会关联任何带载测点。</span>
      <span v-else-if="notes && format === 'csv'" class="warn"
        >已允许附加备注。备注中的个人信息会原样保留，公式前缀会转义。</span
      >
      <span v-else
        >只保留复核所需数据。默认省略个人信息、预测、备注与外部材料，重复点及无效尝试保留原序号。</span
      >
    </div>
    <p class="bad" v-if="preview.error" role="alert">{{ preview.error }}</p>
    <template v-else>
      <p v-if="preview.historical" class="warn">
        含历史求解器或课程版本。导出使用保存时的版本和读数，不重新计算。
      </p>
      <div class="summary">
        <b>{{ preview.summary }}</b><span
          >{{ preview.count }} 条 · {{ preview.invalid }} 条{{ source === 'field' ? '缺测' : '无效' }}</span
        >
      </div>
      <div class="preview-title">{{ format.toUpperCase() }} 内容预览 · 原始精度</div>
      <pre tabindex="0">{{ excerpt }}</pre>
    </template>
    <footer>
      <span :role="failed ? 'alert' : 'status'" :class="{ bad: failed }">{{ feedback }}</span>
      <button :disabled="saving" @click="emit('close')">关闭</button>
      <button class="primary" :disabled="saving || !preview.content" @click="save">
        <Download :size="17" />
        {{ saving ? '正在保存' : '导出 ' + format.toUpperCase() }}
      </button>
    </footer>
  </div>
</template>
<style scoped>
.report {
  display: grid;
  gap: 14px;
  min-width: 0;
}
.bar,
.options,
.privacy,
.summary,
footer,
label {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.options {
  gap: 10px 18px;
}
.spacer,
footer span {
  flex: 1;
}
select {
  max-width: 100%;
}
label {
  min-width: 0;
}
.privacy {
  background: #eff8f6;
  color: var(--good);
  padding: 10px 12px;
  border-radius: 8px;
}
.privacy span {
  flex: 1;
}
.bad,
footer span.bad {
  color: var(--danger);
}
.warn {
  color: var(--accent);
}
.choices {
  width: 100%;
  max-height: 174px;
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: 8px;
}
table {
  width: 100%;
  border-collapse: collapse;
  text-align: left;
  white-space: nowrap;
  font-size: 13px;
}
th,
td {
  padding: 6px 10px;
  border-bottom: 1px solid var(--line);
}
th {
  position: sticky;
  top: 0;
  background: var(--soft);
}
tr:hover td {
  background: #f6f9fd;
}
.summary {
  justify-content: space-between;
}
.summary span,
footer span,
.preview-title {
  color: var(--muted);
  font-size: 13px;
}
pre {
  margin: -8px 0 0;
  overflow: auto;
  max-height: 25vh;
  min-height: 110px;
  max-width: 100%;
  padding: 10px;
  color: #173356;
  background: #f7faff;
  border: 1px solid var(--line);
  border-radius: 8px;
  font:
    13px/1.6 Consolas,
    monospace;
}
.report {
  grid-template-columns: minmax(0, 1fr);
}
footer {
  border-top: 1px solid var(--line);
  padding-top: 12px;
}
</style>
