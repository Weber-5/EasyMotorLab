<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  Cable,
  CircleCheck,
  ClipboardCheck,
  Download,
  Pause,
  Play,
  RotateCcw,
  Save,
  Settings2,
  Square,
  X,
} from '@lucide/vue'
import type { Diagnostic, Selection, ViewId, Wire } from '../domain/types'
import { ratingDefinitions } from '../domain/ratings'
import { quantities } from '../electrical/quantities'
import { benchNetwork, validateWires } from './wiring'
import { labTask, suggestedRanges, ratingsFor } from './tasks'
import {
  labQuality,
  labAction,
  labLocked,
  checkLab,
  idealMeters,
  invalidateLab,
  sample,
  type LabContext,
} from './session'
import { powerFactorSense, reading } from './series'
import WiringPanel from './WiringPanel.vue'
import BenchArt from './BenchArt.vue'
import RecordPlot from './RecordPlot.vue'
import TransformerCheck from './TransformerCheck.vue'

const props = defineProps<
  LabContext & {
    state: Record<string, any>
    digits: number
    readonly: boolean
    issues: Diagnostic[]
    selection?: Selection
  }
>()
const emit = defineEmits<{
  select: [Selection]
  edit: [string, string | number]
  wires: [Wire[]]
  run: []
  cancel: [string]
  navigate: [ViewId]
  review: [string | undefined]
  export: []
}>()
const task = computed(() => labTask(props.machine))
const network = computed(() => benchNetwork(props.machine.family, props.input.params, props.machine.ports))
const wiringOK = computed(() => validateWires(props.machine, props.input).length === 0)
const active = computed(() => props.review?.run ?? props.run)
const q = computed(() => labQuality(props))
const meta = computed(() => props.review?.quantities ?? quantities(props.machine.kind))
const ranges = computed(() => props.review?.ranges ?? props.lab.ranges)
const setup = computed(() => !props.readonly && props.lab.phase === 'setup')
const busy = computed(() => ['running', 'queued', 'cancelling'].includes(props.run?.status ?? ''))
const values = computed(() => {
  const r = active.value
  if (!r || r.status !== 'success' || !r.result) return {}
  if (!props.review && (props.dirty || !['running', 'paused', 'ended'].includes(props.lab.phase))) return {}
  return r.result.values
})
const ratings = computed<Record<string, number>>(() => ratingsFor(props.machine, props.input.params))
const ratingMeta = computed(() => ratingDefinitions(props.machine.family, props.input.params.supply))
const adjustment = computed(() => {
  const key = task.value.variable
  const spec = props.machine.fields.find((s) => s.key === key)
  const nominal = ratings.value[key]
  const maximum = Math.min(nominal * (key === 'field' ? 2 : 1), ranges.value[key], spec?.max ?? Infinity)
  const step = spec?.step ?? 10 ** Math.round(Math.log10(nominal / 150))
  const min = Math.max(spec?.min ?? 0, key === 'load' ? 0 : step)
  if (![min, maximum, step].every(Number.isFinite) || step <= 0 || maximum <= min) return
  const max = Number((min + Math.floor((maximum - min) / step + 1e-9) * step).toPrecision(10))
  const value = props.input.params[key]
  return {
    key,
    value,
    min,
    max,
    step,
    disabled:
      props.readonly ||
      labLocked(props.lab, key) ||
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value < min ||
      value > max,
  }
})
function adjust(event: Event) {
  if (adjustment.value && !adjustment.value.disabled)
    emit('edit', adjustment.value.key, Number((event.target as HTMLInputElement).value))
}
const errors = ref<Diagnostic[]>([])
const confirming = ref(false)
const message = ref('')
const titles = { setup: '配置', checked: '已检查', running: '运行中', paused: '暂停', ended: '已结束' }
const status = computed(() =>
  props.review ? '回看 #' + props.review.sequence : q.value.canRecord ? '可记录' : titles[props.lab.phase],
)
const stage = computed(() => props.state.pane || 'bench')
const columns = computed(() =>
  [
    ...new Set([
      task.value.variable,
      task.value.dependent,
      ...task.value.display,
      'pf',
      'reactive',
      'power',
      'delta',
      'shaftPower',
      'efficiency',
      'rotorFrequency',
      'estimatedRfe',
      'estimatedXm',
    ]),
  ].filter((key) => meta.value[key]),
)
const tableKeys = computed(() => {
  if (props.state.expandedTable) return columns.value
  const auxiliary = { dc: 'current', im: 'speed', sm: 'reactive', tx: 'power' }[props.machine.family]
  return [task.value.variable, task.value.dependent, auxiliary]
})
const shown = computed(() => Object.entries(values.value).filter(([key]) => meta.value[key]))
const fmt = (n: number | undefined) => (n !== undefined && Number.isFinite(n) ? n.toFixed(props.digits) : '—')
const unit = (key: string) => (meta.value[key]?.unit === '1' ? '' : meta.value[key]?.unit)
const summary = (key: string) =>
  [meta.value[key].label, fmt(values.value[key]), unit(key), meta.value[key].direction]
    .filter(Boolean)
    .join(' · ')
const sense = computed(() =>
  Number.isFinite(values.value.pf) ? powerFactorSense(values.value.reactive) : '',
)
function pane(name: string) {
  props.state.pane = stage.value === name ? 'bench' : name
  message.value = ''
}
function check() {
  errors.value = checkLab(props)
  if (!errors.value.length) props.state.pane = 'bench'
  else if (!wiringOK.value) props.state.pane = 'wiring'
}
function start() {
  if (labAction(props, 'start')) emit('run')
}
function record() {
  const row = sample(props, crypto.randomUUID(), new Date().toISOString(), props.state.note ?? '')
  if (!row) return
  props.state.note = ''
  message.value = '已保存 #' + row.sequence + (row.valid ? '' : ' · 异常尝试')
}
function editSetup() {
  if (props.readonly) return
  invalidateLab(props.lab)
  errors.value = []
  props.state.pane = 'settings'
}
function reset() {
  if (labAction(props, 'reset')) {
    confirming.value = false
    props.state.note = ''
    props.state.pane = 'bench'
    errors.value = []
    message.value = ''
  }
}
</script>

<template>
  <div class="view-contents">
    <section class="stage laboratory" aria-label="模拟实验室">
      <header class="toolbar panel">
        <strong>{{ task.name }}</strong>
        <span class="status" role="status">{{ status }}</span>
        <small v-if="stage === 'bench'">台架示意 · 连接以接线页为准</small>
        <button v-if="review" class="primary" @click="emit('review', undefined)">
          <X :size="15" /> 退出回看
        </button>
        <button :class="{ active: stage === 'wiring' }" @click="pane('wiring')">
          <Cable :size="16" /> {{ stage === 'wiring' ? '返回实验台' : '接线' }}
        </button>
        <button :class="{ active: stage === 'settings' }" @click="pane('settings')">
          <Settings2 :size="16" /> {{ stage === 'settings' ? '返回实验台' : '仪表与任务' }}
        </button>
        <button :disabled="!lab.records.length" @click="emit('export')"><Download :size="16" /> 导出</button>
      </header>
      <WiringPanel
        v-if="stage === 'wiring'"
        :machine="machine"
        :input="input"
        :readonly="readonly"
        @wires="emit('wires', $event)"
        @select="emit('select', $event)"
      />
      <section v-else-if="stage === 'settings'" class="panel config">
        <div class="row">
          <strong>实验设置</strong>
          <button v-if="!readonly && !setup" @click="editSetup">重新配置并解除锁定</button>
          <button :disabled="!setup" @click="lab.ranges = suggestedRanges(machine, input.params)">
            采用本侧建议量程
          </button>
        </div>
        <p>{{ task.assumptions }}</p>
        <p>
          {{ network.method }}。{{
            machine.family === 'tx' ? '理想仪表，忽略电流线圈压降、电压线圈分流。' : idealMeters
          }}
        </p>
        <p v-if="machine.family === 'tx'">
          单相 {{ input.params.supply === 'hv' ? '高压侧 H1 / H2' : '低压侧 X1 / X2' }} 供电，额定
          {{ ratings.voltage }} V、{{ ratings.frequency }}
          Hz。反算使用励磁支路电压和扣除一次铜损后的铁损功率。
        </p>
        <p v-else>转矩转速仪串接于轴与负载之间，转速 n = 60ω / 2π。转矩方向从被试机指向测功机。</p>
        <fieldset>
          <legend>允许调节 · 其他条件在检查后锁定</legend>
          <label
            v-for="key of [task.variable, ...task.controls].filter(
              (k) => k !== 'fieldVoltage' || input.params.excitation !== 'shunt',
            )"
            :key="key"
          >
            <input
              type="checkbox"
              :value="key"
              v-model="lab.unlocked"
              :disabled="!setup || key === task.variable"
            />
            {{ meta[key].label }} {{ key === task.variable ? '（自变量）' : '' }}
          </label>
        </fieldset>
        <table class="ranges">
          <thead>
            <tr>
              <th>仪表</th>
              <th>正方向</th>
              <th>量程参考 · 合成铭牌</th>
              <th>满量程</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="key of task.instruments" :key="key">
              <td>{{ meta[key].label }}</td>
              <td>{{ meta[key].direction }}</td>
              <td>{{ ratingMeta[key].label }} {{ fmt(ratings[key]) }} {{ ratingMeta[key].unit }}</td>
              <td>
                <input
                  type="number"
                  min="0"
                  step="any"
                  :aria-label="meta[key].label + '量程'"
                  :disabled="!setup"
                  :value="ranges[key]"
                  @input="lab.ranges[key] = Number(($event.target as HTMLInputElement).value)"
                />
                {{ unit(key) }}
              </td>
            </tr>
          </tbody>
        </table>
        <p>课程建议量程按额定电压、转速的 1.5 倍，其余量按 2 倍选取，向上取到一位小数。可调整为其他正值。</p>
        <p v-if="machine.family === 'tx'">
          变压器容量以 VA
          表示。瓦特表按容量数值选择量程，读数为一次侧有功功率（W）。切换供电侧并提交后，建议量程随试验侧更新。
        </p>
        <p v-else>功率表以额定轴功率为量程参考，读数为{{ meta.power.label }}（W）。</p>
        <button @click="pane('wiring')">查看端子、极性与仪表位置</button>
        <TransformerCheck v-if="machine.family === 'tx' && !readonly" :digits="digits" />
      </section>
      <template v-else>
        <section class="hero panel">
          <div class="art">
            <button v-if="!wiringOK" class="warning" @click="pane('wiring')">接线待修正</button>
            <BenchArt
              :machine="machine"
              :input="input"
              :values="values"
              :meta="meta"
              :digits="digits"
              :valid-wiring="wiringOK"
              :ranges="ranges"
              @select="emit('select', $event)"
            />
          </div>
          <div class="readings">
            <button
              v-for="key of task.display"
              :key="key"
              :title="summary(key)"
              :aria-label="summary(key)"
              :aria-pressed="selection?.kind === 'quantity' && selection.id === key"
              :class="{ over: Math.abs(values[key]) > ranges[key] }"
              @click="emit('select', { kind: 'quantity', id: key })"
            >
              <span>{{ meta[key].label }} {{ key === 'pf' ? sense : '' }}</span>
              <strong
                >{{ fmt(values[key]) }} <small>{{ unit(key) }}</small></strong
              >
            </button>
          </div>
        </section>
        <div class="results">
          <section class="records panel">
            <header>
              <strong>实验记录 · {{ lab.records.length }}</strong>
              <button
                v-if="!state.details || !shown.length"
                @click="state.expandedTable = !state.expandedTable"
              >
                {{ state.expandedTable ? '精简列' : '展开列' }}
              </button>
              <button v-if="shown.length" @click="state.details = !state.details">
                {{ state.details ? '返回记录' : '全部读数' }}
              </button>
              <button @click="emit('navigate', 'electrical')">查看电路</button>
            </header>
            <div v-if="state.details && shown.length" class="scroll" tabindex="0" aria-label="工况读数明细">
              <p v-if="machine.family === 'tx'">
                已扣除一次串联压降与铜损。按支路电压和铁损反算并联参数，折算至当前供电侧。
              </p>
              <p v-else>轴功率 = 轴转矩 × 转速 × 2π / 60 = {{ fmt(values.shaftPower) }} W</p>
              <p v-if="machine.family === 'im'">
                转差率 = (同步转速 − 转速) / 同步转速，转子频率 = |s| × f。
              </p>
              <p v-if="machine.family === 'dc'">电枢电压 = 反电动势 + 电枢电阻压降 + 刷对压降。</p>
              <p v-if="machine.family === 'sm'">
                无功功率 {{ fmt(values.reactive) }} var · {{ sense }}，励磁铜损另计。
              </p>
              <table>
                <tbody>
                  <tr v-for="[key, v] in shown" :key="key">
                    <td>
                      <button class="quiet" @click="emit('select', { kind: 'quantity', id: key })">
                        {{ meta[key].label }}
                      </button>
                    </td>
                    <td>{{ fmt(v) }} {{ unit(key) }}</td>
                    <td>{{ meta[key].direction }}</td>
                  </tr>
                </tbody>
              </table>
              <p v-for="note of active?.result?.notes" :key="note">{{ note }}</p>
            </div>
            <div v-else class="scroll" tabindex="0" aria-label="实验记录表">
              <table>
                <thead>
                  <tr>
                    <th>序号</th>
                    <th v-for="key of tableKeys" :key="key">{{ meta[key].label }}<br />{{ unit(key) }}</th>
                    <th v-if="state.expandedTable">质量与备注</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="row in lab.records"
                    :key="row.id"
                    :class="{ chosen: row.id === review?.id, bad: !row.valid }"
                    @click="emit('review', row.id)"
                  >
                    <td>
                      <button
                        class="quiet"
                        :aria-label="'回看测点 ' + row.sequence"
                        :aria-pressed="row.id === review?.id"
                        @click.stop="emit('review', row.id)"
                      >
                        {{ row.valid ? '●' : '◇' }} {{ row.sequence }}
                      </button>
                    </td>
                    <td v-for="key of tableKeys" :key="key">{{ fmt(reading(row, key)) }}</td>
                    <td v-if="state.expandedTable">{{ row.reason || '有效' }} {{ row.note }}</td>
                  </tr>
                </tbody>
              </table>
              <p v-if="!lab.records.length" class="empty">暂无记录 · 每次手动采样保留独立序号</p>
            </div>
          </section>
          <RecordPlot
            :meta="meta"
            :variable="task.variable"
            :dependent="task.dependent"
            :rows="lab.records"
            :current="review?.id"
            :state="state"
            :digits="digits"
            @review="emit('review', $event)"
          />
        </div>
      </template>
      <section v-if="review" class="evidence panel">
        <strong>回看 #{{ review.sequence }} · {{ review.time }}</strong>
        <span
          >修订 {{ review.run.snapshot.revision }} · {{ review.run.snapshot.model }} ·
          {{ review.reason || '有效' }}</span
        >
        <span>{{ review.note }} · {{ review.runId }}</span>
        <p v-for="s of review.assumptions" :key="s">{{ s }}</p>
      </section>
    </section>

    <aside class="inspector" aria-label="实验控制">
      <section v-if="!readonly" class="actions">
        <header><strong>实验控制</strong><span>稳态解 · 教学仿真</span></header>
        <div v-if="!confirming" class="row">
          <button v-if="setup" class="primary" @click="check"><ClipboardCheck :size="16" /> 检查实验</button>
          <button
            v-if="lab.phase === 'checked'"
            :disabled="dirty || busy || !!issues.length"
            class="primary"
            @click="start"
          >
            <Play :size="15" /> 启动实验
          </button>
          <button
            v-if="lab.phase === 'running' && !busy"
            :disabled="dirty || !!issues.length"
            @click="emit('run')"
          >
            <Play :size="15" /> 计算
          </button>
          <button v-if="busy && run" @click="emit('cancel', run.id)">取消计算</button>
          <button v-if="lab.phase === 'running'" @click="labAction(props, 'pause')">
            <Pause :size="14" /> 暂停
          </button>
          <button v-if="lab.phase === 'paused'" :disabled="dirty" @click="labAction(props, 'resume')">
            继续
          </button>
          <button v-if="!setup && lab.phase !== 'ended'" @click="labAction(props, 'end')">
            <Square :size="13" /> 结束
          </button>
          <button v-if="lab.phase === 'ended'" @click="editSetup">重新配置</button>
          <button class="quiet" @click="confirming = true"><RotateCcw :size="14" /> 重置</button>
        </div>
        <div v-else>
          <p>清空本次预测和未记录备注？已采点、量程与工况草稿将保留。</p>
          <button @click="confirming = false">取消</button>
          <button @click="reset">保留记录并重置</button>
        </div>
        <template v-if="lab.phase === 'running' && !confirming">
          <label class="quick" v-if="adjustment">
            <span>{{ meta[adjustment.key].label }} · {{ adjustment.value }} {{ unit(adjustment.key) }}</span>
            <input
              type="range"
              :min="adjustment.min"
              :max="adjustment.max"
              :step="adjustment.step"
              :value="adjustment.value"
              :disabled="adjustment.disabled"
              aria-label="实验自变量快速调节"
              @input="adjust"
            />
            <span
              >{{ adjustment.min }} – {{ adjustment.max }} {{ unit(adjustment.key) }} ·
              {{ adjustment.disabled ? '请用参数栏调节' : '提交草稿后重算' }}</span
            >
          </label>
          <div class="sample">
            <input v-model="state.note" placeholder="备注（可选）" aria-label="采点备注" />
            <button class="primary" :disabled="!q.canRecord" @click="record">
              <Save :size="15" /> 记录数据
            </button>
          </div>
          <button v-if="!q.canRecord && q.canAttempt" @click="record">保存异常尝试</button>
          <div v-if="q.canRecord" class="ok"><CircleCheck :size="15" /> 读数与工况一致</div>
          <p v-for="issue of q.issues" :key="issue.field" :class="{ bad: q.canAttempt }">
            {{ issue.message }}
          </p>
          <p v-if="message" role="status">{{ message }}</p>
        </template>
        <div v-if="setup">
          <p>{{ task.question }}</p>
          <textarea
            v-model="lab.prediction"
            aria-label="趋势预测"
            rows="2"
            placeholder="写下你的预测（可选）"
          />
          <p v-for="(issue, i) of errors" :key="i" class="bad" role="alert">{{ issue.message }}</p>
        </div>
      </section>
      <div class="conditions">
        <strong>{{ meta[task.variable].label }} · 自变量</strong>
        <p>{{ task.assumptions }}</p>
        <p v-if="machine.family === 'tx'">
          试验侧 · {{ input.params.supply === 'hv' ? '高压 H1/H2' : '低压 X1/X2' }}，{{ ratings.voltage }} V /
          {{ ratings.frequency }} Hz
        </p>
        <p v-else>
          {{ ratingMeta.voltage.label }} {{ ratings.voltage }} V · {{ ratingMeta.current.label }}
          {{ ratings.current }} A · {{ ratings.speed }} r/min
        </p>
        <details
          :open="lab.revealed"
          @toggle="!readonly && (lab.revealed = ($event.target as HTMLDetailsElement).open)"
        >
          <summary>查看趋势解释与原预测</summary>
          <p>预测 · {{ (review ? review.prediction : lab.prediction) || '未填写' }}</p>
          <p>{{ task.explanation }}</p>
        </details>
      </div>
      <slot name="related" />
      <slot name="parameters" />
    </aside>
  </div>
</template>

<style scoped>
.laboratory {
  display: flex;
  flex-direction: column;
  gap: 10px;
  container-type: size;
}
.laboratory > * {
  flex-shrink: 0;
}
header,
.row,
.toolbar,
.ok,
.sample {
  display: flex;
  align-items: center;
  gap: 7px;
}
header,
.row,
.toolbar {
  flex-wrap: wrap;
}
header strong {
  margin-right: auto;
}
.toolbar {
  padding: 8px 12px;
}
.toolbar strong {
  margin: 0;
  font-size: 16px;
}
.toolbar .status {
  margin-right: auto;
  background: #e6f6f1;
  color: #065e4a;
  border-radius: 5px;
  padding: 4px 9px;
  font-weight: 600;
}
.hero {
  display: flex;
  flex-direction: column;
  background: linear-gradient(160deg, #ecf5ff, #cbdff6);
  overflow: hidden;
}
.art {
  height: clamp(144px, min(25.65cqw, 100cqh - 392px), 356px);
  position: relative;
}
.warning {
  position: absolute;
  top: 8px;
  left: 8px;
  color: var(--danger);
  border-color: var(--danger);
}
.readings {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  margin: 0 12px 10px;
  border-radius: 8px;
  background: white;
  box-shadow: 0 2px 8px #2e59801f;
}
.readings button {
  display: flex;
  flex-direction: column;
  border: 0;
  gap: 2px;
  padding: 6px 2px;
  background: none;
  font-size: 13px;
}
.readings button + button {
  border-left: 1px solid var(--line);
}
.readings strong {
  font-size: clamp(16px, 2cqw, 26px);
  color: var(--blue);
  overflow-wrap: anywhere;
}
.readings small {
  font-size: 13px;
}
.readings button:hover {
  background: var(--soft);
}
.readings button[aria-pressed='true'] {
  background: var(--soft);
  box-shadow: inset 0 -3px 0 var(--blue);
}
.readings .over strong,
.bad {
  color: var(--danger);
}
.results {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr);
  flex: 1 1 0;
  gap: 10px;
  min-height: 248px;
  grid-template-rows: minmax(0, 1fr);
}
.records,
.config,
.evidence {
  padding: 10px 12px;
}
.records {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.scroll {
  position: relative;
  overflow: auto;
  flex: 1 1 0;
  min-height: 125px;
  max-height: 398px;
  scrollbar-width: thin;
}
table {
  border-collapse: separate;
  border-spacing: 0;
  white-space: nowrap;
  width: 100%;
  font-size: 13px;
}
td,
th {
  padding: 5px 10px;
  text-align: right;
  border-bottom: 1px solid var(--line);
}
td:first-child,
th:first-child {
  text-align: left;
  padding-left: 4px;
  position: sticky;
  left: 0;
  background: white;
}
th {
  font-weight: 500;
  background: #eef4fc;
  color: var(--muted);
  position: sticky;
  top: 0;
  z-index: 1;
}
th:first-child {
  background: #eef4fc;
  z-index: 2;
}
.records tbody tr {
  cursor: pointer;
}
.records tbody tr:hover td,
.records .chosen td {
  background: var(--soft);
}
.records button {
  font-size: 13px;
  padding-inline: 7px;
}
.toolbar small {
  color: var(--muted);
}
@container (max-width:960px) {
  .toolbar small {
    display: none;
  }
}
.empty {
  padding: 16px 0;
  text-align: center;
  color: var(--muted);
}
.actions,
.conditions {
  padding: 12px;
  border-bottom: 1px solid var(--line);
}
.actions header {
  font-size: 15px;
  margin-bottom: 9px;
}
.actions header span,
.conditions p,
p,
.evidence span {
  display: block;
  font-size: 13px;
  color: var(--muted);
  line-height: 1.55;
  margin: 6px 0;
}
.actions button {
  font-size: 13px;
  padding-inline: 8px;
}
.actions textarea {
  box-sizing: border-box;
  width: 100%;
  resize: vertical;
}
.actions .sample {
  margin: 8px 0;
}
.quick {
  margin-top: 8px;
  display: grid;
  gap: 5px;
  padding: 8px 10px;
  background: var(--soft);
  border-radius: 7px;
  font-size: 13px;
}
.quick input {
  width: 100%;
}
.quick span:last-child {
  font-size: 12px;
  color: var(--muted);
}
.sample input {
  min-width: 0;
  flex: 1;
  width: 0;
}
summary {
  cursor: pointer;
  color: var(--blue);
  font-size: 13px;
}
.ok {
  font-size: 13px;
  color: var(--good);
}
.config {
  overflow-x: auto;
}
.config fieldset {
  margin: 14px 0;
  border: 1px solid var(--line);
  border-radius: 8px;
}
.config label {
  display: inline-flex;
  gap: 5px;
  align-items: center;
  margin-right: 14px;
}
.config input[type='number'] {
  width: 92px;
}
.config .row strong {
  margin-right: auto;
}
.ranges td,
.ranges th {
  text-align: left;
}
@container (max-width:740px) {
  .results {
    grid-template-columns: 1fr;
    grid-template-rows: repeat(2, minmax(240px, auto));
    flex: none;
  }
  .readings button {
    font-size: 12px;
  }
  .art {
    height: 26cqw;
  }
}
@container (max-width:550px) {
  .toolbar strong {
    font-size: 14px;
  }
  .toolbar button {
    padding: 4px 7px;
    gap: 4px;
    font-size: 12px;
  }
  .readings strong {
    font-size: 14px;
  }
  .readings small {
    font-size: 11px;
  }
}
@container (max-height: 630px) {
  .toolbar {
    padding: 5px 10px;
  }
  .art {
    height: clamp(138px, min(25.65cqw, 100cqh - 368px), 220px);
  }
  .readings {
    margin: 0 9px 7px;
  }
  .readings button {
    padding: 3px 2px;
    gap: 0;
  }
  .records {
    padding: 7px 10px;
    gap: 4px;
  }
  .records td,
  .records th {
    padding-block: 3px;
  }
  .results {
    min-height: 236px;
  }
}
</style>
