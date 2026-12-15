<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { ArrowRight, CircleAlert, FileCheck2, FolderOpen } from '@lucide/vue'
import type { Machine } from '../domain/types'
import type { Case } from '../domain/case'
import { familyNames } from '../domain/catalog'
import { previewMigration, confirmMigration, type Action, type MigrationPreview } from './index'
import windings from '../../../../cases/migration-windings.json?raw'
import transformer from '../../../../cases/migration-transformer.json?raw'
import unsupported from '../../../../cases/migration-unsupported.json?raw'

const props = defineProps<{ library: Machine[] }>()
const emit = defineEmits<{ confirm: [Machine, Case]; cancel: [] }>()
const file = ref<HTMLInputElement>()
const report = shallowRef<MigrationPreview>()
const filter = ref<Action | 'all'>('all')
const message = ref('')
const reading = ref(false)
const sourceLabel = ref('')
let text = ''
let request = 0
const actions: Record<Action, string> = {
  keep: '保留',
  convert: '单位换算',
  default: '候选默认',
  skip: '跳过',
  unresolved: '待补充',
}
const examples = [
  { name: '多绕组与零电流', text: windings },
  { name: '变压器换侧', text: transformer },
  { name: '永磁机不兼容', text: unsupported },
]
const counts = computed(() =>
  Object.entries(actions).map(([key, label]) => ({
    key: key as Action,
    label,
    total: report.value?.rows.filter((row) => row.action === key).length ?? 0,
  })),
)
const rows = computed(() =>
  report.value?.rows.filter((r) => filter.value === 'all' || r.action === filter.value),
)
function show(source: string, name: string) {
  request++
  text = source
  filter.value = 'all'
  sourceLabel.value = name
  message.value = ''
  reading.value = false
  report.value = previewMigration(source, props.library)
}
async function selectFile() {
  const selected = file.value?.files?.[0]
  if (!selected) return
  file.value!.value = ''
  const ticket = ++request
  text = ''
  report.value = undefined
  message.value = ''
  if (selected.size > 1024 * 1024 || !selected.name.toLowerCase().endsWith('.json')) {
    message.value = '请选择 1 MiB 以内的独立 JSON 配置文件。'
    return
  }
  reading.value = true
  try {
    const source = new TextDecoder('utf-8', { fatal: true }).decode(await selected.arrayBuffer())
    if (ticket === request) show(source, '本地配置')
  } catch {
    if (ticket === request) message.value = '读取失败。请核对文件权限与 UTF-8 编码。'
  } finally {
    if (ticket === request) reading.value = false
  }
}
function confirm() {
  const p = report.value
  if (!p?.targetKey || message.value || reading.value) return
  try {
    const { machine, c } = confirmMigration(text, props.library, p)
    text = ''
    report.value = undefined
    emit('confirm', machine, c)
  } catch (e) {
    message.value = e instanceof Error ? e.message : '目标已变化，请重新预检。'
  }
}
function cancel() {
  request++
  text = ''
  report.value = undefined
  emit('cancel')
}
</script>

<template>
  <div class="migration">
    <header>
      <button @click="file?.click()" :disabled="reading"><FolderOpen :size="17" /> 选择旧版 JSON</button>
      <input ref="file" type="file" accept=".json,application/json" hidden @change="selectFile" />
      <span>匿名示例</span>
      <button
        v-for="s of examples"
        :key="s.name"
        :class="{ active: report && sourceLabel === s.name }"
        @click="show(s.text, s.name)"
      >
        {{ s.name }}
      </button>
    </header>
    <p v-if="message" role="alert" class="error">{{ message }}</p>
    <div v-if="report" class="content">
      <div class="summary" role="status">
        <div>
          <small>{{ sourceLabel }}</small
          ><strong>{{ report.format }} · 版本 {{ report.version }}</strong>
        </div>
        <ArrowRight :size="19" />
        <div>
          <small>拟匹配的设备与拓扑</small
          ><strong
            >{{ report.family ? familyNames[report.family] : '尚未匹配' }} {{ report.topology }}</strong
          >
        </div>
        <div v-if="report.targetKey">
          <small>新建本地修订</small><code>{{ report.targetKey }}</code>
        </div>
      </div>
      <section v-if="report.errors.length" role="alert" class="errors" tabindex="0">
        <strong><CircleAlert :size="16" /> 暂不能迁移</strong>
        <p v-for="(issue, i) in report.errors" :key="i">
          <code>{{ issue.field }}</code> · {{ issue.message }}
        </p>
      </section>
      <nav aria-label="筛选预检差异">
        <button :aria-pressed="filter === 'all'" @click="filter = 'all'">
          全部 {{ report.rows.length }}
        </button>
        <button
          v-for="item of counts"
          :key="item.key"
          :aria-pressed="filter === item.key"
          :disabled="!item.total"
          @click="filter = item.key"
        >
          {{ item.label }} {{ item.total }}
        </button>
      </nav>
      <div class="diff" tabindex="0" aria-label="逐项字段差异">
        <table>
          <thead>
            <tr>
              <th>处理</th>
              <th>原字段</th>
              <th>原值</th>
              <th>目标值</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(r, i) of rows" :key="i">
              <td>
                <b :class="r.action">{{ actions[r.action] }}</b>
              </td>
              <td>
                <code>{{ r.field }}</code>
              </td>
              <td>{{ r.before }}</td>
              <td>{{ r.target ?? '—' }}</td>
              <td>{{ r.note }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
    <section v-else class="empty">
      <FileCheck2 :size="30" />
      <h3>{{ reading ? '正在读取所选配置' : '先核对字段，再创建副本' }}</h3>
      <p>
        支持 SM4 设备或工况 v1，以及带相别、端子、绕向和单位的 EasyMotorLab.legacy
        v1。可先选择匿名示例查看差异。
      </p>
    </section>
    <p class="notice">
      源文件只读。确认后沿用内置模板，新参数放入未提交草稿。默认项需复核，历史读数、旧模型资产和校准结论不会迁入。
    </p>
    <footer>
      <button @click="cancel">取消</button>
      <button class="primary" :disabled="!report?.targetKey || !!message || reading" @click="confirm">
        确认并打开新草稿
      </button>
    </footer>
  </div>
</template>

<style scoped>
.migration,
.content {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.migration {
  font-size: 13px;
  color: var(--ink);
}
header,
footer,
nav,
.summary,
.errors strong {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}
header span {
  margin-left: 10px;
  color: var(--muted);
}
footer {
  justify-content: flex-end;
}
.summary {
  background: var(--soft);
  border-radius: 9px;
  padding: 11px 14px;
  gap: 16px;
}
.summary > div {
  display: grid;
  gap: 2px;
}
.summary small {
  font-size: 12px;
  color: var(--muted);
}
.summary div:last-child:not(:nth-child(3)) {
  margin-left: auto;
}
.summary code {
  font-size: 13px;
}
.errors,
.error {
  color: var(--danger);
  background: #fff3f3;
  border-radius: 7px;
  padding: 9px 12px;
  max-height: 114px;
  overflow: auto;
}
.errors strong {
  margin-bottom: 4px;
}
nav button {
  border: 0;
  padding: 4px 9px;
}
nav button[aria-pressed='true'] {
  background: var(--ink);
  color: white;
}
.diff {
  max-height: min(40vh, 400px);
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: 9px;
}
table {
  width: 100%;
  text-align: left;
  border-spacing: 0;
  line-height: 1.5;
}
th,
td {
  padding: 8px 10px;
  vertical-align: top;
  overflow-wrap: anywhere;
  max-width: 200px;
}
th {
  position: sticky;
  top: 0;
  background: #edf3fa;
  z-index: 1;
}
td {
  border-top: 1px solid #e6eef6;
}
td:first-child,
th {
  white-space: nowrap;
}
td:last-child,
.notice {
  color: var(--muted);
}
.keep {
  color: var(--good);
}
.convert {
  color: var(--blue);
}
.unresolved {
  color: var(--danger);
}
.default {
  color: var(--accent);
}
.skip {
  color: var(--muted);
}
.empty {
  display: grid;
  justify-items: center;
  text-align: center;
  gap: 8px;
  padding: 28px;
  background: #f6f9fd;
  border: 1px dashed #c4d4eb;
  border-radius: 10px;
}
.empty svg {
  color: var(--blue);
}
.empty p {
  max-width: 460px;
  color: var(--muted);
}
</style>
