<script setup lang="ts">
import { computed } from 'vue'
import { Activity, Cable, ChartNoAxesCombined, CirclePlay, List, Network, Square } from '@lucide/vue'
import type {
  Diagnostic,
  Input,
  Linked,
  Machine,
  Run,
  Selection,
  SteadyResult,
  ViewId,
} from '../domain/types'
import { quantities } from './index'
import Circuit from './Circuit.vue'
import Phasor from './Phasor.vue'
import Balance from './Balance.vue'

const props = defineProps<{
  machine: Machine
  input: Input
  linked: Linked
  selection?: Selection
  state: Record<string, any>
  digits: number
  dirty: boolean
  readonly: boolean
  issues: Diagnostic[]
  run?: Run<SteadyResult>
}>()
const emit = defineEmits<{
  select: [Selection | undefined]
  run: []
  cancel: [string]
  navigate: [ViewId]
}>()
const dc = computed(() => props.machine.kind === 'dc')
const result = computed(() => (props.run?.status === 'success' ? props.run.result : undefined))
const meta = computed(() => quantities(props.machine.kind))
const page = computed(() => props.state.page ?? 'diagram')
const busy = computed(() => props.run && ['queued', 'running', 'cancelling'].includes(props.run.status))
const status = computed(() => {
  if (props.dirty) return '工况已变更，请检查右侧参数并提交。'
  if (props.issues.length) return props.issues[0].message
  if (props.run?.error) return props.run.error.message
  if (busy.value) return '正在求解当前工况…'
  if (props.run?.status === 'cancelled') return '计算已取消。'
  if (props.readonly) return '此记录没有可读取的稳态解。'
  return '确认运行参数后，点击“计算稳态”。'
})
const cards = computed(
  () =>
    ({
      dc: ['current', 'speed', 'emf', 'shaftPower'],
      im: ['lineCurrent', 'slip', 'power', 'speed'],
      sm: ['lineCurrent', 'pf', 'reactive', 'delta'],
      tx: ['current', 'power', 'secondaryVoltage', 'pf'],
    })[props.machine.family],
)
const tabs = computed(() => [
  { key: 'diagram', label: dc.value ? '电路与电压' : '电路与相量', icon: Network },
  ...(dc.value ? [] : [{ key: 'power', label: '功率流', icon: ChartNoAxesCombined }]),
  { key: 'wires', label: '虚拟接线', icon: Cable },
  { key: 'data', label: '全部读数', icon: List },
])
const choose = (s?: Selection) => emit('select', s)
const highlight = (id: string) => props.selection?.kind === 'quantity' && props.selection.id === id
const format = (key: string, value: number) =>
  key.endsWith('Error') ? value.toExponential(3) : value.toFixed(props.digits)
const direction = computed(() => {
  const v = result.value?.values
  if (!v || !('pf' in v)) return ''
  return v.reactive > 0 ? '滞后 · 吸收无功' : v.reactive < 0 ? '超前 · 送出无功' : '同相'
})
</script>

<template>
  <div class="view-contents">
    <section class="stage electrical">
      <div class="workspace">
        <div class="toolbar panel">
          <button
            v-for="t in tabs"
            :key="t.key"
            :class="page === t.key ? 'active' : 'quiet'"
            :aria-pressed="page === t.key"
            @click="state.page = t.key"
          >
            <component :is="t.icon" :size="16" />{{ t.label }}
          </button>
          <button v-if="busy && run" class="action" @click="emit('cancel', run.id)">
            <Square :size="15" />取消
          </button>
          <button
            v-else
            class="action primary"
            :disabled="dirty || readonly || !!issues.length"
            @click="emit('run')"
          >
            <CirclePlay :size="17" />计算稳态
          </button>
        </div>
        <slot v-if="page === 'wires'" name="wiring" />
        <template v-else>
          <div v-if="result" class="cards panel">
            <button
              v-for="key in cards"
              :key="key"
              :class="highlight(key) ? 'active' : 'quiet'"
              :title="meta[key].direction"
              @click="choose({ kind: 'quantity', id: key })"
            >
              <span>{{ meta[key].label }}</span>
              <strong
                >{{ result.values[key] != null ? format(key, result.values[key]) : '—' }}
                <small v-if="meta[key].unit !== '1'">{{ meta[key].unit }}</small>
              </strong>
              <span v-if="key === 'pf'">{{ direction }}</span>
            </button>
          </div>
          <div v-else class="status panel" role="status" :class="{ error: issues.length || run?.error }">
            <Activity :size="18" />{{ status }}
          </div>
          <section v-if="page === 'data' && result" class="panel data">
            <h3>稳态解 · 原始数据</h3>
            <table>
              <thead>
                <tr>
                  <th>物理量</th>
                  <th>数值</th>
                  <th>单位</th>
                  <th>方向与定义</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(value, key) in result.values" :key="key">
                  <td>
                    <button
                      :class="highlight(key) ? 'active' : 'quiet'"
                      @click="choose({ kind: 'quantity', id: key })"
                    >
                      {{ meta[key]?.label ?? key }}
                    </button>
                  </td>
                  <td tabindex="0" :title="String(value) + ' ' + (meta[key]?.unit ?? '')">
                    {{ format(key, value) }}
                  </td>
                  <td>{{ meta[key]?.unit }}</td>
                  <td>{{ meta[key]?.direction }}</td>
                </tr>
              </tbody>
            </table>
            <template v-if="!dc">
              <h3>复数有效值 · 余弦基准 exp(+jωt)</h3>
              <table>
                <thead>
                  <tr>
                    <th>符号</th>
                    <th>实部</th>
                    <th>虚部</th>
                    <th>单位</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="(v, key) in result.vectors" :key="key">
                    <td>{{ key }}</td>
                    <td tabindex="0" :title="String(v[0]) + (key.startsWith('I') ? ' A' : ' V')">
                      {{ v[0].toFixed(digits) }}
                    </td>
                    <td tabindex="0" :title="String(v[1]) + (key.startsWith('I') ? ' A' : ' V')">
                      {{ v[1].toFixed(digits) }}
                    </td>
                    <td>{{ key.startsWith('I') ? 'A' : 'V' }}</td>
                  </tr>
                </tbody>
              </table>
            </template>
          </section>
          <div v-else class="diagrams">
            <Circuit
              class="panel"
              :kind="machine.kind"
              :params="input.params"
              :linked="linked"
              :selection="selection"
              :digits="digits"
              :result="result"
              :state="state"
              @select="choose"
            />
            <div v-if="!result" class="panel empty">
              <Activity :size="38" :stroke-width="1.4" />
              <h3>{{ dc ? '电压平衡与功率流' : '运行相量与功率流' }}</h3>
              <p>需要当前工况的有效稳态解。</p>
              <p>可先选择左图元件，查看它与实体、磁路的关联。</p>
            </div>
            <Balance
              v-else-if="dc || page === 'power'"
              class="panel"
              :values="result.values"
              :digits="digits"
              :quantities="meta"
              @select="choose"
            />
            <Phasor
              v-else
              class="panel"
              :kind="machine.kind"
              :input="input"
              :result="result"
              :state="state"
              :digits="digits"
              @select="choose"
            />
          </div>
          <div v-if="result" class="notes">
            <span>{{ direction }}</span>
            <span>电压残差 {{ result.values.kvlError.toExponential(2) }} V</span>
            <span>电流残差 {{ result.values.kclError.toExponential(2) }} A</span>
            <details>
              <summary>模型假设与适用范围</summary>
              <p v-for="note in result.notes" :key="note">{{ note }}</p>
            </details>
          </div>
        </template>
      </div>
    </section>
    <aside class="inspector">
      <slot name="related" />
      <slot name="parameters" />
    </aside>
  </div>
</template>

<style scoped>
.electrical {
  container-type: inline-size;
}
.workspace {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 100%;
}
.toolbar,
.notes,
.status {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}
.toolbar {
  padding: 7px 9px;
}
.toolbar .action {
  margin-left: auto;
}
.cards {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  padding: 5px;
}
.cards button {
  flex-wrap: wrap;
  justify-content: flex-start;
  gap: 4px 10px;
  color: var(--muted);
  font-size: 13px;
  text-align: left;
}
.cards button:not(:last-child) {
  border-right-color: var(--line);
}
.cards strong {
  font-size: 18px;
  color: var(--ink);
  font-weight: 600;
  overflow-wrap: anywhere;
}
.cards small {
  font-size: 13px;
  font-weight: 400;
}
.cards span:nth-child(3) {
  font-size: 12px;
  color: var(--good);
}
.status {
  padding: 12px 14px;
  background: var(--soft);
  color: #164d9f;
  gap: 10px;
}
.status.error {
  color: var(--danger);
  background: #fff4f5;
}
.diagrams {
  display: grid;
  grid-template-columns: minmax(0, 41fr) minmax(0, 59fr);
  flex: 1;
  gap: 10px;
}
.empty {
  display: flex;
  flex-direction: column;
  text-align: center;
  justify-content: center;
  align-items: center;
  color: var(--muted);
  gap: 6px;
  padding: 22px;
  min-height: 340px;
}
.empty svg {
  color: #668ec0;
}
.empty h3 {
  color: var(--ink);
}
.notes {
  gap: 5px 18px;
  font-size: 13px;
  color: var(--muted);
  padding: 0 6px;
}
.notes span:first-child {
  color: var(--good);
}
.notes span:empty {
  display: none;
}
.notes details {
  margin-left: auto;
}
.notes details[open] {
  width: 100%;
}
.data {
  padding: 12px;
}
.data h3 {
  margin: 8px 0;
}
.data table {
  border-collapse: collapse;
  width: 100%;
  text-align: left;
}
.data td,
.data th {
  border-bottom: 1px solid var(--line);
  padding: 6px;
}
.data th {
  background: var(--soft);
  font-weight: 500;
}
.data td:nth-child(2) {
  font-weight: 600;
}
.data button {
  color: var(--blue);
}
@container (max-width:710px) {
  .diagrams {
    grid-template-columns: 1fr;
  }
  .toolbar button {
    padding: 4px 6px;
  }
  .cards strong {
    font-size: 15px;
  }
}
</style>
