<script setup lang="ts">
import { computed } from 'vue'
import { ChartNoAxesCombined } from '@lucide/vue'
import type { Quantity } from '../domain/types'
import type { Observation } from './session'
import { series, type PlotPoint } from './series'

const props = defineProps<{
  rows: Observation[]
  meta: Record<string, Quantity>
  variable: string
  dependent: string
  state: Record<string, any>
  current?: string
  digits: number
}>()
const emit = defineEmits<{ review: [string] }>()
const x = computed(() => props.state.x || props.variable)
const y = computed(() => props.state.y || props.dependent)
const choices = computed(() =>
  Object.keys(props.meta).filter(
    (k) =>
      !k.endsWith('Error') &&
      ([props.variable, props.dependent].includes(k) ||
        props.rows.some((row) => Number.isFinite(row.run.result?.values[k]))),
  ),
)
const traces = computed(() => series(props.rows, props.variable, x.value, y.value))
const points = computed(() =>
  traces.value.flatMap((t) => t.points).filter((p) => p.x !== undefined && p.y !== undefined),
)
const color = (i: number) => ['#155ee8', '#b54711', '#05796c', '#8c4ab3'][i % 4]
function axis(values: number[], start: number, length: number) {
  let lo = Infinity,
    hi = -Infinity
  for (const v of values) {
    lo = Math.min(v, lo)
    hi = Math.max(v, hi)
  }
  const padding = hi === lo ? Math.abs(hi) * 0.05 || 1 : (hi - lo) * 0.1
  const span = hi - lo + 2 * padding
  lo -= padding
  const precision = Math.min(8, Math.max(0, 2 - Math.floor(Math.log10(span))))
  const project = (v: number | undefined) => start + ((v! - lo) / span) * length
  const ticks = Array.from({ length: 5 }, (_, i) => {
    const v = lo + (i * span) / 4
    return { position: project(v), label: Number(v.toFixed(precision)).toString() }
  })
  return { ticks, project }
}
const horizontal = computed(() =>
  axis(
    points.value.map((p) => p.x!),
    68,
    380,
  ),
)
const vertical = computed(() =>
  axis(
    points.value.map((p) => p.y!),
    163,
    -141,
  ),
)
function label(k: string) {
  const q = props.meta[k]
  return q.label + (q.unit === '1' ? '' : ' / ' + q.unit)
}
function describe(p: PlotPoint) {
  return (
    '#' +
    p.row.sequence +
    ' · ' +
    label(x.value) +
    ' ' +
    p.x +
    ' · ' +
    label(y.value) +
    ' ' +
    p.y +
    ' ' +
    p.row.reason
  )
}
function condition(r: Observation) {
  const p = r.run.snapshot.input.params
  const keys = [
    'supply',
    'excitation',
    'connection',
    'sequence',
    'voltage',
    'frequency',
    'fieldVoltage',
    'load',
  ]
  return keys
    .filter(
      (k) =>
        k !== props.variable && p[k] !== undefined && !(k === 'fieldVoltage' && p.excitation === 'shunt'),
    )
    .map(
      (k) =>
        (({ hv: '高压侧', lv: '低压侧', shunt: '并励', separate: '他励', D: 'Δ' }) as Record<string, string>)[
          String(p[k])
        ] ?? String(p[k]) + (props.meta[k]?.unit ?? ''),
    )
    .join(' · ')
}
</script>

<template>
  <section class="plot panel" aria-label="特性曲线">
    <header>
      <strong>特性曲线</strong>
      <label v-for="axisId of ['x', 'y']" :key="axisId">
        {{ axisId === 'x' ? '横' : '纵' }}
        <select
          :aria-label="axisId === 'x' ? '曲线横轴' : '曲线纵轴'"
          :value="axisId === 'x' ? x : y"
          @change="state[axisId] = ($event.target as HTMLSelectElement).value"
        >
          <option v-for="k of choices" :key="k" :value="k">{{ label(k) }}</option>
        </select>
      </label>
    </header>
    <div v-if="!points.length" class="empty">
      <ChartNoAxesCombined :size="29" />
      {{ rows.length ? '所选量暂无可绘制的读数，请查阅记录表。' : '记录首个测点后显示曲线' }}
    </div>
    <template v-else>
      <svg viewBox="0 0 478 191" role="group" :aria-label="label(y) + ' 随 ' + label(x) + ' 变化'">
        <g v-for="t in horizontal.ticks" :key="'x' + t.position">
          <line :x1="t.position" :x2="t.position" y1="22" y2="163" />
          <text :x="t.position" y="183" text-anchor="middle">{{ t.label }}</text>
        </g>
        <g v-for="t in vertical.ticks" :key="'y' + t.position">
          <line x1="68" x2="448" :y1="t.position" :y2="t.position" />
          <text x="62" :y="t.position + 4" text-anchor="end">{{ t.label }}</text>
        </g>
        <g v-for="(trace, i) in traces" :key="i" :stroke="color(i)">
          <template v-if="x === 'field'">
            <rect
              v-for="([lo, hi], j) in trace.crossings"
              :key="'q' + j"
              :x="horizontal.project(lo)"
              y="22"
              :width="horizontal.project(hi) - horizontal.project(lo)"
              height="141"
              stroke="#b35910"
              stroke-dasharray="3 3"
              stroke-width=".65"
              fill="#f6ae44"
              fill-opacity=".2"
            >
              <title>相邻观测点之间 Q 换向 · {{ lo }}–{{ hi }} A</title>
            </rect>
          </template>
          <polyline
            v-for="(segment, k) in trace.segments"
            :key="k"
            :points="segment.map((p) => horizontal.project(p.x) + ',' + vertical.project(p.y)).join(' ')"
            stroke-width="1.8"
            fill="none"
            :stroke-dasharray="i % 2 ? '3 4' : '7 3'"
          />
          <template v-for="p of trace.points" :key="p.row.id">
            <g
              v-if="p.x !== undefined && p.y !== undefined"
              role="button"
              tabindex="0"
              class="point"
              :aria-label="describe(p)"
              :aria-pressed="current === p.row.id"
              :transform="'translate(' + horizontal.project(p.x) + ' ' + vertical.project(p.y) + ')'"
              @click="emit('review', p.row.id)"
              @keydown.enter="emit('review', p.row.id)"
              @keydown.space.prevent="emit('review', p.row.id)"
            >
              <title>{{ describe(p) }}</title>
              <circle r="10" fill="transparent" stroke="none" />
              <path
                v-if="p.row.id === trace.minCurrent?.id && y === 'lineCurrent'"
                d="M-5 -15H5L0 -8Z"
                fill="#ac4600"
                stroke="none"
              />
              <circle v-if="p.row.id === current" r="8" stroke="#ac4600" fill="none" stroke-width="2.5" />
              <path
                v-if="!p.row.valid"
                d="M-6 0L0 -6L6 0L0 6Z"
                fill="white"
                stroke="#ac2b35"
                stroke-width="2"
              />
              <circle v-else-if="i % 2 === 0" r="4.8" :fill="color(i)" stroke="white" />
              <rect v-else x="-5" y="-5" width="10" height="10" :fill="color(i)" stroke="white" />
            </g>
          </template>
        </g>
      </svg>
      <footer>
        <div v-for="(trace, i) in traces" :key="i">
          <span :style="{ color: color(i) }">{{ i % 2 === 0 ? '●' : '■' }} {{ i + 1 }} 组</span>
          {{ condition(trace.points[0].row) }}
          <div v-if="trace.minCurrent">
            离散最小线电流 #{{ trace.minCurrent.sequence }} ·
            {{ trace.minCurrent.run.result!.values.lineCurrent.toFixed(digits) }} A
            <span v-for="([a, b], j) of trace.crossings" :key="j"> · Q 换向区间 {{ a }}–{{ b }} A</span>
            <span v-if="!trace.crossings.length"> · 尚无换向区间</span>
          </div>
        </div>
        <span>虚线连接相邻有效点 · ◇ 异常 · 缺值见表</span>
      </footer>
    </template>
  </section>
</template>

<style scoped>
.plot {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 10px 12px;
}
header,
label {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
}
header {
  flex-wrap: wrap;
}
strong {
  margin-right: auto;
  color: var(--ink);
  font-size: 14px;
}
select {
  min-width: 0;
  max-width: 128px;
  font-size: 12px;
}
.plot > svg {
  width: 100%;
  height: 0;
  min-height: 124px;
  max-height: 340px;
  flex: 1;
}
text {
  font: 14px 'Segoe UI';
  fill: #3a5677;
}
line {
  stroke: #dae4f0;
}
.point {
  cursor: pointer;
}
.point:hover,
.point:focus {
  outline: 2px solid var(--blue);
}
footer {
  color: var(--muted);
  font-size: 12px;
  line-height: 1.45;
  overflow: auto;
  max-height: 82px;
  flex-shrink: 0;
}
@container (max-height:630px) {
  .plot {
    padding: 7px 10px;
  }
  .plot > svg {
    min-height: 123px;
  }
  footer {
    max-height: 54px;
  }
}
.empty {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 142px;
  color: var(--muted);
}
</style>
