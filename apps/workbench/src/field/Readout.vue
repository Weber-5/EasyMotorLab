<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { SlidersHorizontal, ChartSpline, Download, Table2, X, Pin } from '@lucide/vue'
import fine from '../../../../tests/fixtures/femm-rotor-fine-4.2.csv?raw'
import regular from '../../../../tests/fixtures/femm-rotor-4.2.csv?raw'
import { digest } from '../domain/identity'
import type { SectionKind, Input } from '../domain/types'
import { type SamplePath, type XY, parseCircle, comparePeak, samplePath } from './sampling'
import type { FieldResult } from './compute'
import type { fieldRecord } from './record'
import { compatible } from './calibration'
import { fieldFields } from './parameters'

const props = defineProps<{
  record: NonNullable<ReturnType<typeof fieldRecord>>
  frame: FieldResult
  kind: SectionKind
  input: Input
  digits: number
  state: Record<string, any>
  sampleIndex: number
}>()
const emit = defineEmits<{ point: [i: number]; export: [] }>()
const r = computed(() => props.record)
const s = computed(() => props.record.samples[props.sampleIndex])
const units = computed(() => (r.value.path.kind === 'circle' ? '°' : ' mm'))
const format = (n: number | null, d = props.digits) => (n === null ? '域外' : n.toFixed(d))
const dialog = ref<HTMLDialogElement>(),
  table = ref<HTMLDialogElement>()
const edit = ref<SamplePath>({ ...r.value.path })
const error = ref('')
const points = ref('')
function settings() {
  edit.value = { ...r.value.path }
  if (edit.value.kind === 'line') points.value = edit.value.points.map((p) => p.join(', ')).join('\n')
  error.value = ''
  dialog.value?.showModal()
}
function apply() {
  const current = edit.value
  if (current.kind === 'line') {
    const pts = points.value
      .trim()
      .split(/\r?\n/)
      .map((line) =>
        line
          .trim()
          .split(/(?:\s*[,，]\s*|\s+)/)
          .map((n) => (n === '' ? NaN : Number(n))),
      )
    if (
      pts.length < 2 ||
      pts.length > 32 ||
      pts.some(
        (xy, i) =>
          xy.length !== 2 ||
          xy.some((n) => !Number.isFinite(n) || Math.abs(n) > 1e6) ||
          (i > 0 && xy[0] === pts[i - 1][0] && xy[1] === pts[i - 1][1]),
      )
    ) {
      error.value = '每行一组 x, y 坐标，需要 2～32 个点，相邻点不能重复。'
      return
    }
    current.points = pts as XY[]
  } else if (
    !Number.isFinite(current.radiusMm) ||
    current.radiusMm <= 0 ||
    !Number.isFinite(current.startDeg)
  ) {
    error.value = '请输入正半径和有效起角。'
    return
  }
  if (!Number.isInteger(current.count) || current.count < 2 || current.count > 8192) {
    error.value = '采样数须为 2 至 8192 之间的整数。'
    return
  }
  props.state.path = { ...current }
  emit('point', 0)
  dialog.value?.close()
}
function reset() {
  props.state.path = undefined
  emit('point', 0)
  dialog.value?.close()
}
const chart = computed(() => {
  const pts = r.value.samples
  let max = 0
  for (const p of pts) max = Math.max(max, Math.abs(p.value ?? 0))
  if (!max) max = 1
  let curve = '',
    start = true
  for (let i = 0; i < pts.length; i++) {
    const v = pts[i].value
    if (v === null) {
      start = true
      continue
    }
    curve +=
      (start ? 'M' : 'L') + ((200 * i) / (pts.length - 1)).toFixed(3) + ' ' + (48 - (v / max) * 43).toFixed(3)
    start = false
  }
  return { curve, max }
})
function hover(e: PointerEvent) {
  const rect = (e.currentTarget as SVGElement).getBoundingClientRect()
  const index = Math.round(((e.clientX - rect.left) / rect.width) * (r.value.samples.length - 1))
  emit('point', Math.max(0, Math.min(r.value.samples.length - 1, index)))
}

const refChoice = computed(() => props.state.reference ?? 'fine')
const reference = computed(() => {
  const { path, harmonic } = r.value
  if (
    path.kind !== 'circle' ||
    !harmonic ||
    path.count !== r.value.mesh.angularNodes ||
    !compatible(props.kind, props.input, path) ||
    r.value.boundary !== 'outerAz0'
  )
    return
  return parseCircle(refChoice.value === 'fine' ? fine : regular, path.radiusMm, harmonic.order)
})
// Compare only physically identical inputs and sample definitions. A pinned
// series carries no mesh buffers and never supplies an experimental reading.
const comparisonKey = computed(() =>
  digest({
    kind: props.kind,
    model: r.value.model,
    boundary: r.value.boundary,
    geometry: fieldFields(props.kind)
      .filter((p) => p.group !== 'mesh')
      .map((p) => [p.key, props.input.params[p.key]]),
    windings: props.input.windings,
    path: props.state.path ?? 'default',
  }),
)
function pin() {
  props.state.pinned = {
    key: comparisonKey.value,
    triangles: r.value.mesh.triangles,
    values: r.value.samples.map((s) => s.value),
    path: { ...r.value.path },
  }
}
const difference = computed(() => {
  const pinned = props.state.pinned
  if (!pinned || pinned.key !== comparisonKey.value || !Array.isArray(pinned.values)) return
  let current = r.value.samples
  if (pinned.values.length !== current.length) {
    if (props.state.path || r.value.path.kind !== 'circle' || pinned.path?.count !== pinned.values.length)
      return
    // An automatic mid-gap path follows the grid. Re-evaluate the new field
    // at the pinned count, without replacing the native harmonic samples.
    current = samplePath(props.frame, { ...r.value.path, count: pinned.values.length })
  }
  let max = 0,
    count = 0
  for (let i = 0; i < current.length; i++) {
    const value = current[i].value
    if (value !== null && Number.isFinite(pinned.values[i])) {
      count++
      max = Math.max(max, Math.abs(pinned.values[i] - value))
    }
  }
  return count ? max : undefined
})
const errorToRef = computed(() =>
  reference.value ? comparePeak(r.value.harmonic!.peakT, reference.value.peak) : undefined,
)
const page = ref(0)
const pageSize = 24
const pages = computed(() => Math.ceil(r.value.samples.length / pageSize))
watch(pages, () => {
  page.value = 0
})
function openTable() {
  page.value = Math.floor(props.sampleIndex / pageSize)
  table.value?.showModal()
}
</script>

<template>
  <div class="readout">
    <header>
      <h3><ChartSpline :size="17" /> 路径采样</h3>
      <button class="icon quiet" aria-label="采样设置" title="采样设置" @click="settings">
        <SlidersHorizontal :size="16" />
      </button>
    </header>
    <div class="desc">
      <template v-if="r.path.kind === 'circle'"
        >r = {{ Number(r.path.radiusMm.toFixed(4)) }} mm ·
        {{ r.path.clockwise ? '顺时针' : '逆时针' }}</template
      >
      <template v-else
        >{{ r.path.points.length === 2 ? '直线' : '折线' }} ·
        {{ format(r.samples.at(-1)!.station, 2) }} mm</template
      >
      · {{ r.samples.length }} 点
    </div>
    <div class="value">
      <b>{{ r.path.component }} / T</b><small>±{{ chart.max.toPrecision(3) }}</small
      ><strong>{{ format(s.value) }}</strong>
    </div>
    <svg
      class="chart"
      viewBox="0 0 200 96"
      preserveAspectRatio="none"
      role="img"
      aria-label="路径原始采样曲线"
      @pointermove="hover"
      @pointerdown="hover"
    >
      <path d="M0 5H200M0 91H200M50 0V96M100 0V96M150 0V96" stroke="#deebfa" stroke-width=".8" />
      <path d="M0 48H200" stroke="#9ab3ca" stroke-dasharray="3 3" />
      <path
        :d="chart.curve"
        fill="none"
        stroke="#135de3"
        stroke-width="1.65"
        vector-effect="non-scaling-stroke"
      />
      <g :transform="'translate(' + (200 * sampleIndex) / (r.samples.length - 1) + ' 0)'">
        <path d="M0 0V96" stroke="#cc6800" stroke-width="1" />
        <circle
          v-if="s.value !== null"
          :cy="48 - (s.value / chart.max) * 43"
          r="3.7"
          fill="#d56417"
          stroke="white"
        />
      </g>
    </svg>
    <div class="axis">
      <span>{{ format(r.samples[0].station, 1) }}{{ units }}</span
      ><b>{{ format(s.station, 2) }}{{ units }}</b>
      <span>{{ format(r.samples.at(-1)!.station, 1) }}{{ units }}</span>
    </div>
    <input
      aria-label="采样点"
      type="range"
      min="0"
      :max="r.samples.length - 1"
      step="1"
      :value="sampleIndex"
      @input="emit('point', +($event.target as HTMLInputElement).value)"
    />
    <div class="coords">#{{ sampleIndex + 1 }}　({{ format(s.xMm, 2) }}, {{ format(s.yMm, 2) }}) mm</div>
    <div class="actions">
      <button @click="openTable"><Table2 :size="14" />原始序列</button>
      <button @click="emit('export')"><Download :size="14" />导出采样</button>
    </div>
    <div class="compare">
      <template v-if="r.harmonic">
        <div class="line">
          <b>第 {{ r.harmonic.order }} 空间谐波</b><strong>{{ r.harmonic.peakT.toFixed(6) }} T</strong>
        </div>
        <small>径向峰值 · 从圆周 A<sub>z</sub> 提取</small>
      </template>
      <div v-if="reference && errorToRef" class="reference">
        <div class="line">
          <select
            aria-label="FEMM 参考"
            :value="refChoice"
            @change="state.reference = ($event.target as HTMLSelectElement).value"
          >
            <option value="fine">FEMM 加密</option>
            <option value="regular">FEMM 普通</option>
          </select>
          <span>{{ reference.peak.toFixed(6) }} T</span>
        </div>
        <div class="line">
          <span>相对差 {{ ((errorToRef.relative ?? 0) * 100).toFixed(2) }}%</span>
          <b :class="(errorToRef.relative ?? 0) > 0.02 ? 'warn' : 'pass'">{{
            (errorToRef.relative ?? 0) > 0.02 ? '待加密' : '≤ 2% 目标'
          }}</b>
        </div>
        <small
          >以所选 {{ reference.count }} 点参考为分母。峰值差 {{ errorToRef.absolute.toFixed(6) }} T。</small
        >
      </div>
      <p v-else>无同条件外部参考。固定当前序列后，仅修改网格加密倍数再比较。</p>
      <button class="pin" @click="pin">
        <Pin :size="14" />{{ state.pinned ? '更新对照序列' : '固定对照序列' }}
      </button>
      <p v-if="state.pinned">
        <template v-if="difference !== undefined"
          >与 {{ state.pinned.triangles }} 单元的同路径 {{ state.pinned.values.length }} 点相比，最大绝对差
          {{ difference.toExponential(3) }} T。</template
        >
        <template v-else>工况、路径或分量不符，或无有效采样，无法对照。</template>
      </p>
      <p>
        × {{ r.mesh.refinement }} {{ r.mesh.refinement <= 2 ? '粗网格' : '加密网格' }} · 外边界 A<sub>z</sub>
        = 0。尖角峰值不代表材料饱和。
      </p>
    </div>
    <dialog ref="dialog" aria-label="采样设置">
      <header>
        <h3>采样设置</h3>
        <button class="icon quiet" aria-label="关闭设置" @click="dialog?.close()"><X :size="17" /></button>
      </header>
      <form @submit.prevent="apply">
        <template v-if="edit.kind === 'circle'">
          <label
            >圆周半径 / mm<input
              v-model.number="edit.radiusMm"
              type="number"
              min=".0001"
              max="1000000"
              step="any"
              required
          /></label>
          <label
            >机械起角 / °<input
              v-model.number="edit.startDeg"
              type="number"
              min="-360"
              max="360"
              step="any"
              required
          /></label>
          <label
            >分量<select v-model="edit.component">
              <option value="Br">径向 Br</option>
              <option value="Bt">沿路径切向 Bt</option>
            </select></label
          >
          <label><input type="checkbox" v-model="edit.clockwise" /> 顺时针行进</label>
          <label><input type="checkbox" v-model="edit.closed" /> 附加同相终点，不计入谐波</label>
        </template>
        <template v-else>
          <label
            >折点 / mm　每行一对 x, y
            <textarea rows="4" v-model="points" required></textarea>
          </label>
          <label
            >分量<select v-model="edit.component">
              <option value="Bx">水平方向 Bx</option>
              <option value="By">竖直方向 By</option>
              <option value="Bt">沿路径切向 Bt</option>
            </select></label
          >
        </template>
        <label
          >等距采样数<input v-model.number="edit.count" type="number" min="2" max="8192" step="1" required
        /></label>
        <p>域外留空。B 取命中单元原值，A<sub>z</sub> 使用节点线性插值。</p>
        <div class="warn" v-if="error">{{ error }}</div>
        <div class="actions">
          <button type="button" @click="reset">恢复默认</button
          ><button class="primary" type="submit">应用路径</button>
        </div>
      </form>
    </dialog>
    <dialog ref="table" class="table" aria-label="原始序列">
      <header>
        <h3>原始序列 · {{ r.path.component }}</h3>
        <button class="icon quiet" aria-label="关闭序列" @click="table?.close()"><X :size="17" /></button>
      </header>
      <p>选中序号定位至截面。表中显示六位小数，CSV 保留完整计算精度。单元从 0 编号。</p>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th>序号</th>
              <th>{{ r.path.kind === 'circle' ? '机械角 / °' : '距离 / mm' }}</th>
              <th>x / mm</th>
              <th>y / mm</th>
              <th>A<sub>z</sub> / Wb·m⁻¹</th>
              <th>Bx / T</th>
              <th>By / T</th>
              <th>选定 {{ r.path.component }} / T</th>
              <th>单元</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(v, i) in r.samples.slice(page * pageSize, (page + 1) * pageSize)" :key="i">
              <td>
                <button
                  @click="
                    emit('point', page * pageSize + i)
                    table?.close()
                  "
                >
                  {{ page * pageSize + i + 1 }}
                </button>
              </td>
              <td v-for="(n, j) in [v.station, v.xMm, v.yMm, v.az, v.bx, v.by, v.value]" :key="j">
                {{ format(n, 6) }}
              </td>
              <td>{{ v.cell ?? '—' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="line">
        <button :disabled="page <= 0" @click="page--">上一页</button><span>{{ page + 1 }} / {{ pages }}</span>
        <button :disabled="page >= pages - 1" @click="page++">下一页</button
        ><button @click="emit('export')">导出 CSV</button>
      </div>
    </dialog>
  </div>
</template>
<style scoped>
header,
.axis,
.value,
.line,
.actions,
h3,
form label {
  display: flex;
  align-items: center;
  gap: 6px;
  justify-content: space-between;
}
h3 svg,
.value strong {
  color: var(--blue);
}
.desc,
.coords,
p,
small,
.axis {
  color: var(--muted);
  font-size: 12px;
}
.desc {
  margin: 1px 0 8px;
}
.value strong {
  font-size: 18px;
}
.chart {
  display: block;
  width: 100%;
  height: clamp(80px, 12vh, 146px);
  cursor: crosshair;
  background: #f6faff;
  border-radius: 4px;
  margin: 4px 0;
}
.axis b {
  color: var(--accent);
}
input[type='range'] {
  width: 100%;
  height: 16px;
}
.actions {
  margin: 9px 0 14px;
}
.actions button,
.pin {
  flex: 1;
  font-size: 12px;
  min-height: 29px;
  padding: 4px 6px;
}
.compare {
  border-top: 1px solid var(--line);
  padding-top: 11px;
}
.line {
  margin: 4px 0;
}
.line strong {
  color: var(--blue);
}
.line select {
  max-width: 116px;
  font-size: 12px;
  padding: 4px;
  min-height: 27px;
}
.pin {
  margin-top: 7px;
  width: 100%;
}
.reference {
  margin-top: 6px;
}
p,
small {
  line-height: 1.6;
  margin-top: 7px;
}
.warn {
  color: var(--accent);
}
.pass {
  color: var(--good);
}
dialog {
  color: var(--ink);
  border: 1px solid var(--line);
  border-radius: 12px;
  box-shadow: 0 16px 48px #0b243c30;
  padding: 18px;
  width: min(380px, 90vw);
  max-height: 90vh;
}
dialog::backdrop {
  background: #152a4855;
}
form label {
  margin: 12px 0;
}
form label:has(input[type='checkbox']) {
  justify-content: flex-start;
}
form label:has(textarea) {
  display: grid;
  justify-content: stretch;
}
form input[type='number'],
form select {
  width: 145px;
}
form .actions {
  margin: 17px 0 0;
}
.table {
  width: min(1050px, 94vw);
}
.scroll {
  overflow: auto;
  max-height: 58vh;
  margin: 13px 0;
}
table {
  border-collapse: collapse;
  width: 100%;
  font-size: 12px;
  white-space: nowrap;
}
th,
td {
  text-align: right;
  border-bottom: 1px solid var(--line);
  padding: 4px 8px;
}
th {
  position: sticky;
  top: 0;
  background: #edf4ff;
}
td button {
  min-height: 25px;
  padding: 2px 7px;
}
</style>
