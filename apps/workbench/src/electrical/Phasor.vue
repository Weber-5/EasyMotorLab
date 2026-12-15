<script setup lang="ts">
import { computed, ref } from 'vue'
import { Minus, Plus, RotateCcw, StepForward } from '@lucide/vue'
import type { Input, SectionKind, Selection, SteadyResult } from '../domain/types'
import { angle, buildDiagram, magnitude, project, rotate, type Complex, type Layer } from './vectors'

const props = defineProps<{
  kind: SectionKind
  input: Input
  result: SteadyResult
  state: Record<string, any>
  digits: number
}>()
const emit = defineEmits<{ select: [Selection | undefined] }>()
const hover = ref('')
const settings = props.state
const layer = computed<Layer>(() =>
  settings.layer === 'sequence' && props.kind !== 'transformer' ? 'sequence' : 'running',
)
const diagrams = computed(() =>
  buildDiagram(
    props.kind,
    props.result.vectors,
    layer.value,
    settings.series === 'line' ? 'line' : 'phase',
    props.input.params.supply === 'hv',
  ),
)
const vectors = computed(() => diagrams.value.filter((v) => !v.guide))
const references = computed(() => vectors.value.filter((v) => magnitude(v.vector) > 0))
const reference = computed(
  () => references.value.find((v) => v.id === settings.reference) ?? references.value[0],
)
const turned = computed(() => rotate(diagrams.value, reference.value.vector))
const mode = computed(() => settings.unit ?? 'both')
const entries = computed(() =>
  turned.value.filter((v) => !v.guide && (mode.value === 'both' || v.unit === mode.value)),
)
const selected = computed(() => entries.value.find((v) => v.id === settings.chosen) ?? entries.value[0])
const active = computed(() => entries.value.find((v) => v.id === hover.value) ?? selected.value)
const step = computed(() => Math.min(settings.step ?? entries.value.length, entries.value.length))
const plot = computed(() => {
  const enabled = entries.value.slice(0, step.value).map((v) => v.id)
  // Stepping changes visibility only. The scale and origin must stay fixed.
  const full = turned.value.filter((v) => mode.value === 'both' || v.unit === mode.value)
  const drawing = project(full, 480, 300, settings.zoom ?? 1, selected.value.id)
  drawing.lines = drawing.lines.filter((v) =>
    v.guide ? step.value === entries.value.length : enabled.includes(v.id),
  )
  return drawing
})
const fmt = (n: number) => n.toFixed(props.digits)
function info(v: Complex) {
  const arg = angle(v)
  return (
    fmt(v[0]) +
    (v[1] < 0 ? ' − j' : ' + j') +
    fmt(Math.abs(v[1])) +
    (arg === undefined ? ' · 无相角' : ' ∠ ' + fmt(arg) + '°')
  )
}
function pick(id: string) {
  const index = entries.value.findIndex((v) => v.id === id)
  if (index < 0) return
  settings.chosen = id
  settings.step = Math.max(step.value, index + 1)
  emit('select', entries.value[index].target)
}
function change(key: string, value: string) {
  settings[key] = value
  delete settings.step
  delete settings.chosen
  hover.value = ''
  settings.zoom = 1
}
function reset() {
  change('unit', 'both')
  delete settings.reference
}
function next() {
  settings.step = step.value === entries.value.length ? 1 : step.value + 1
  pick(entries.value[settings.step - 1].id)
}
function direction(id: string) {
  const v = turned.value.find((v) => v.id === id)?.rotated
  return v ? Math.atan2(v[1], v[0]) : 0
}
const guides = computed(() => {
  if (layer.value !== 'running' || props.kind !== 'sm' || mode.value === 'V') return []
  const q = direction('E')
  return [q, q - Math.PI / 2].map((theta, i) => {
    const dx = Math.cos(theta),
      dy = -Math.sin(theta)
    const [x, y] = plot.value.origin
    const distance = (p: number, d: number, total: number) => (d > 0 ? (total - p - 12) / d : (-p + 12) / d)
    const span = Math.min(Math.abs(distance(x, dx, 480)), Math.abs(distance(y, dy, 300)))
    return { label: i ? 'd' : 'q', dx, dy, tx: x + span * dx, ty: y + span * dy }
  })
})
const arcs = computed(() => {
  if (layer.value !== 'running' || mode.value !== 'both') return []
  const [x, y] = plot.value.origin
  return ['I', 'E'].flatMap((id, i) => {
    if (!plot.value.lines.some((l) => l.id === id && l.length > 0)) return []
    const from = direction(id),
      to = direction('U'),
      r = i ? 44 : 28
    const diff = Math.atan2(Math.sin(to - from), Math.cos(to - from))
    const point = (t: number) => x + r * Math.cos(t) + ',' + (y - r * Math.sin(t))
    return [
      { id, d: 'M' + point(from) + ' A ' + r + ' ' + r + ' 0 0 ' + (diff > 0 ? 0 : 1) + ' ' + point(to) },
    ]
  })
})
</script>

<template>
  <section class="phasors">
    <div class="row heading">
      <strong>{{ layer === 'running' ? '运行相量' : '三相相序' }}</strong>
      <template v-if="kind !== 'transformer'">
        <button class="quiet" @click="change('layer', layer === 'running' ? 'sequence' : 'running')">
          {{ layer === 'running' ? '三相相序' : '运行相量' }}
        </button>
        <select
          v-if="layer === 'sequence'"
          aria-label="线量与相量"
          :value="settings.series ?? 'phase'"
          @change="change('series', ($event.target as HTMLSelectElement).value)"
        >
          <option value="phase">相量</option>
          <option value="line">线量</option>
        </select>
      </template>
      <select
        aria-label="电压电流显示"
        :value="mode"
        @change="change('unit', ($event.target as HTMLSelectElement).value)"
      >
        <option value="both">电压与电流</option>
        <option value="V">仅电压</option>
        <option value="A">仅电流</option>
      </select>
    </div>
    <div class="row controls">
      <label
        >基准
        <select
          aria-label="相量参考轴"
          :value="reference.id"
          @change="change('reference', ($event.target as HTMLSelectElement).value)"
        >
          <option v-for="v in references" :key="v.id" :value="v.id">{{ v.name }}</option>
        </select>
      </label>
      <button @click="next" title="逐段构造，末步后重新开始">
        <StepForward :size="15" />逐段 {{ step }}/{{ entries.length }}
      </button>
      <span class="tools">
        <button class="icon" aria-label="缩小" :disabled="!(settings.zoom > 1)" @click="settings.zoom /= 2">
          <Minus :size="15" />
        </button>
        <button
          class="icon"
          aria-label="放大选中相量"
          :disabled="settings.zoom >= 128"
          @click="settings.zoom = (settings.zoom ?? 1) * 2"
        >
          <Plus :size="15" />
        </button>
        <button class="icon" aria-label="恢复全部相量" @click="reset">
          <RotateCcw :size="15" />
        </button>
      </span>
    </div>
    <div class="plot">
      <svg viewBox="0 0 480 300" role="img" aria-label="复平面上的电压和电流相量，向上为虚部正方向">
        <defs>
          <pattern
            id="ph-grid"
            x="0"
            y="0"
            width="40"
            height="40"
            patternUnits="userSpaceOnUse"
            :patternTransform="'translate(' + plot.origin.join(' ') + ')'"
          >
            <path d="M 40 0 H 0 V 40" fill="none" stroke="#dce8f5" />
          </pattern>
        </defs>
        <rect width="480" height="300" fill="url(#ph-grid)" />
        <path
          :d="'M 0 ' + plot.origin[1] + ' h 480 M ' + plot.origin[0] + ' 0 v 300'"
          stroke="#97abc2"
          fill="none"
        />
        <g fill="#526b86" font-size="13">
          <text x="453" :y="Math.max(14, plot.origin[1] - 7)">Re</text>
          <text :x="plot.origin[0] + 6" y="16">Im</text>
        </g>
        <g v-for="g in guides" :key="g.label">
          <line
            :x1="plot.origin[0] - g.dx * 550"
            :x2="plot.origin[0] + g.dx * 550"
            :y1="plot.origin[1] - g.dy * 550"
            :y2="plot.origin[1] + g.dy * 550"
            stroke="#7990ac"
            stroke-dasharray="6 4"
          />
          <text :x="g.tx" :y="g.ty" class="label" fill="#526b86">{{ g.label }}</text>
        </g>
        <path
          v-for="arc in arcs"
          :key="arc.id"
          :d="arc.d"
          fill="none"
          :stroke="arc.id === 'I' ? '#007c73' : '#7e42bd'"
          stroke-width="2"
        />
        <g
          v-for="line in plot.lines"
          :key="line.id"
          :style="{ color: line.color }"
          :class="{ pickable: !line.guide }"
          @mouseenter="hover = line.id"
          @mouseleave="hover = ''"
          @click="pick(line.id)"
        >
          <line
            :x1="line.from[0]"
            :y1="line.from[1]"
            :x2="line.to[0]"
            :y2="line.to[1]"
            stroke="currentColor"
            :stroke-width="line.guide ? 1.3 : line.id === active.id ? 3.8 : 2.3"
            :stroke-dasharray="line.guide ? '5 4' : undefined"
          />
          <template v-if="!line.guide">
            <line
              :x1="line.from[0]"
              :y1="line.from[1]"
              :x2="line.to[0]"
              :y2="line.to[1]"
              stroke="transparent"
              stroke-width="12"
            />
            <polygon :points="line.head" fill="currentColor" />
          </template>
        </g>
        <g v-for="line in plot.lines" :key="'label-' + line.id">
          <text
            v-if="line.label"
            :x="line.label[0]"
            :y="line.label[1]"
            :fill="line.color"
            class="label pickable"
            @mouseenter="hover = line.id"
            @mouseleave="hover = ''"
            @click="pick(line.id)"
          >
            {{ line.name }}
          </text>
        </g>
      </svg>
    </div>
    <div class="scale row">
      <span>每格</span>
      <span v-for="unit of ['V', 'A'] as const" :key="unit" v-show="mode === 'both' || mode === unit"
        >{{ (40 / plot.scales[unit]).toPrecision(3) }} {{ unit }}</span
      >
      <span v-if="layer === 'running'" class="angles">
        <b v-if="result.values.delta != null" style="color: #7e42bd">δ {{ fmt(result.values.delta) }}°</b>
        <b v-if="result.values.phi != null" style="color: #007c73">φ {{ fmt(result.values.phi) }}°</b>
      </span>
      <span v-else>{{ input.params.sequence }} · {{ input.params.connection === 'D' ? 'Δ' : 'Y' }} 接</span>
    </div>
    <div class="row chips">
      <button
        v-for="(v, index) in entries"
        :key="v.id"
        :style="{ color: v.color, opacity: index >= step ? 0.55 : 1 }"
        :class="{ active: selected.id === v.id }"
        :title="v.name + ' = ' + info(v.rotated) + ' ' + v.unit"
        @mouseenter="hover = v.id"
        @mouseleave="hover = ''"
        @click="pick(v.id)"
      >
        {{ v.name }}
      </button>
    </div>
    <div class="inspect">
      <span
        ><strong :style="{ color: active.color }">{{ active.name }}</strong
        >　{{ fmt(magnitude(active.vector)) }} {{ active.unit }}　{{ info(active.rotated) }}</span
      >
      <span>原始坐标　{{ info(active.vector) }}　{{ active.unit }}</span>
    </div>
  </section>
</template>

<style scoped>
.phasors {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 400px;
  padding: 10px 12px;
  gap: 7px;
}
.row,
.tools,
.angles {
  display: flex;
  gap: 6px;
  align-items: center;
  flex-wrap: wrap;
}
.heading strong {
  font-size: 16px;
  margin-right: auto;
}
.tools,
.angles {
  margin-left: auto;
}
.row button,
.row select {
  font-size: 13px;
  padding: 4px 8px;
  min-height: 29px;
}
.row .icon {
  width: 29px;
  height: 29px;
  min-width: 29px;
  padding: 0;
}
.plot {
  min-height: 185px;
  flex: 1;
  position: relative;
  overflow: hidden;
  border: 1px solid #e0eaf6;
  border-radius: 8px;
  background: #fbfdff;
}
.plot > svg {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
}
.label {
  text-anchor: middle;
  dominant-baseline: middle;
  font:
    600 16px 'Segoe UI',
    sans-serif;
  stroke: #fff;
  stroke-width: 4px;
  paint-order: stroke;
}
.pickable {
  cursor: pointer;
}
.scale,
.inspect {
  font-size: 12px;
  color: var(--muted);
}
.scale span {
  white-space: nowrap;
}
.angles b {
  font-weight: 600;
}
.chips {
  gap: 4px;
}
.chips button {
  font-weight: 600;
  padding: 3px 7px;
  min-height: 26px;
}
.inspect {
  display: grid;
  gap: 3px;
  background: #f3f7fd;
  padding: 7px 10px;
  border-radius: 7px;
  overflow-wrap: anywhere;
}
.inspect span:first-child {
  color: var(--ink);
  font-size: 13px;
}
</style>
