<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount, watch, watchEffect, toRaw } from 'vue'
import {
  CirclePlay,
  RotateCw,
  Square,
  Play,
  Pause,
  ChevronLeft,
  ChevronRight,
  ScanLine,
  TriangleAlert,
  Check,
  Clock3,
  SlidersHorizontal,
} from '@lucide/vue'
import type { Diagnostic, Input, Machine, Linked, Run, Selection, ViewId } from '../domain/types'
import { scanAngles, withAngle, type FieldSequence, type ScanSpec } from './compute'
import { makeSection, type Section } from './section'
import { draw, range, scaleColors, screen, type Layers } from './drawing'
import { locate } from './sampling'
import { slotKey, zonesFor } from './selection'
import { fieldRecord } from './record'
import { defaultScan, matchesFieldPlan } from './history'
import Readout from './Readout.vue'

const props = defineProps<{
  machine: Machine
  input: Input
  selection?: Selection
  linked: Linked
  state: Record<string, any>
  dirty: boolean
  readonly: boolean
  digits: number
  issues: Diagnostic[]
  run?: Run<FieldSequence>
}>()
const emit = defineEmits<{
  select: [selection: Selection | undefined]
  navigate: [view: ViewId]
  edit: [key: string, value: string | number]
  cancel: [id: string]
  run: [scan?: ScanSpec]
  samples: []
}>()

const kind = computed(() => props.machine.kind)
const rotating = computed(() => kind.value !== 'transformer')
const defaults: Layers = { cloud: true, mesh: false, flux: true, arrows: false, marks: true, cap: 2 }
const toggles = { cloud: '磁密', flux: '磁力线', arrows: '方向', mesh: '网格', marks: '标记' }
const layers = computed<Layers>(() => ({ ...defaults, ...props.state.layers }))
function toggle(key: keyof typeof toggles) {
  props.state.layers = { ...layers.value, [key]: !layers.value[key] }
}
function setCap(event: Event) {
  const el = event.target as HTMLInputElement
  const cap = Number(el.value)
  if (cap > 0 && Number.isFinite(cap)) {
    props.state.layers = { ...layers.value, cap }
    props.state.scaleLocked = true
  }
  el.value = String(layers.value.cap)
}
const scanMode = computed(
  () =>
    rotating.value &&
    (props.readonly && props.run ? props.run.snapshot.analysis === 'scan' : !!props.state.scanning),
)
const scan = computed<ScanSpec>(
  () => (props.readonly && props.run ? props.run.snapshot.scan : props.state.scan) ?? defaultScan,
)
const stale = computed(
  () => props.run && !props.readonly && !matchesFieldPlan(props.run.snapshot, props.state),
)
function updateScan(key: keyof ScanSpec, event: Event) {
  const el = event.target as HTMLInputElement
  props.state.scan = {
    ...scan.value,
    [key]: key === 'includeEnd' ? el.checked : el.value === '' ? '' : el.valueAsNumber,
  }
}
const planned = computed(() => {
  if (!scanMode.value) return
  try {
    return { angles: scanAngles(kind.value, props.input.params, scan.value) }
  } catch (e) {
    return { error: (e as Diagnostic).message }
  }
})
const running = computed(() => ['queued', 'running', 'cancelling'].includes(props.run?.status ?? ''))
const blocked = computed(
  () =>
    props.readonly ||
    props.dirty ||
    props.issues.length ||
    running.value ||
    planned.value?.error ||
    !section.value,
)
const frames = computed(() =>
  props.run?.status === 'success' && !props.dirty && !stale.value ? (props.run.result?.frames ?? []) : [],
)
const frameIndex = computed<number>(() =>
  Number.isSafeInteger(props.state.frame) && frames.value[props.state.frame] ? props.state.frame : 0,
)
// Completed frame data is immutable. Track frame replacement once rather
// than running Vue dependency tracking on every element in the mesh.
const frame = computed(() => toRaw(frames.value[frameIndex.value]))
const frameInput = computed(() =>
  frame.value?.angleDeg === undefined ? props.input : withAngle(props.input, frame.value.angleDeg),
)
const p = computed(() => frameInput.value.params as Record<string, number>)
const preview = computed(() => {
  const t = performance.now()
  try {
    return { section: makeSection(kind.value, frameInput.value), duration: performance.now() - t }
  } catch (e) {
    return { error: (e as Diagnostic).message }
  }
})
const section = computed<Section | undefined>(() => preview.value.section)
const quality = computed(() => (frame.value ? range(frame.value, layers.value.cap) : undefined))
function fitScale(max: number) {
  if (!(max > 0)) return
  const unit = 10 ** Math.floor(Math.log10(max))
  props.state.layers = { ...layers.value, cap: Number((Math.ceil(max / unit) * unit).toPrecision(6)) }
}
watch(
  frame,
  (f) => {
    if (f && !props.state.scaleLocked && quality.value?.max) {
      if (quality.value.max < 1.5) fitScale(quality.value.max)
      props.state.scaleLocked = true
    }
  },
  { immediate: true },
)
const record = computed(() => {
  if (!frame.value) return
  try {
    return fieldRecord(toRaw(props.run), props.state)
  } catch {
    return undefined
  }
})
const sampleIndex = computed(() =>
  Math.max(
    0,
    Math.min(
      (record.value?.samples.length ?? 1) - 1,
      Number.isSafeInteger(props.state.point) ? props.state.point : 0,
    ),
  ),
)
const sample = computed(() => record.value?.samples[sampleIndex.value])
const highlight = computed(() =>
  zonesFor(props.machine, props.input, section.value?.zones ?? [], props.selection, props.linked),
)
const selected = computed(() => {
  const i = props.state.zone
  return section.value?.zones[i] && highlight.value.includes(i) ? i : highlight.value[0]
})
const zones = computed(() => section.value?.zones ?? [])
const slotRows = computed(() => slotKey(frameInput.value, zones.value))
const phaseLabels = computed(() => new Map(slotRows.value.map((s) => [s.slot, s.phase])))
const slotsOpen = ref(false)
const zone = computed(() => zones.value[selected.value])
function pick(tag: number) {
  const z = zones.value[tag]
  props.state.zone = tag
  if (!z) emit('select', undefined)
  else emit('select', z.winding ? { kind: 'winding', id: z.winding } : { kind: 'region', id: z.id })
}
function point(i: number) {
  props.state.point = i
}
const box = ref<HTMLDivElement>(),
  canvas = ref<HTMLCanvasElement>()
const size = ref([0, 0])
const transform = computed(() =>
  screen(size.value[0], size.value[1], section.value?.width ?? 1, section.value?.height ?? 1),
)
const cursor = computed(() => {
  const s = sample.value,
    t = transform.value
  if (!s || s.value === null) return
  return { left: t.px(s.xMm) + 'px', top: t.py(s.yMm) + 'px' }
})
let resize: ResizeObserver | undefined
onMounted(() => {
  resize = new ResizeObserver(([entry]) => {
    size.value = [entry.contentRect.width, entry.contentRect.height]
  })
  resize.observe(box.value!)
})
watchEffect(
  () => {
    if (!canvas.value || !section.value || !size.value[0]) return
    draw(
      canvas.value,
      section.value,
      kind.value,
      p.value,
      transform.value,
      frame.value,
      layers.value,
      highlight.value,
      record.value?.samples ?? [],
      phaseLabels.value,
    )
  },
  { flush: 'post' },
)

function pickCanvas(ev: MouseEvent) {
  const t = transform.value,
    x = t.mmX(ev.offsetX),
    y = t.mmY(ev.offsetY)
  const data = record.value?.samples
  if (data) {
    let d = Infinity,
      choice = 0
    data.forEach((v, i) => {
      const dist = Math.hypot(x - v.xMm, y - v.yMm)
      if (dist < d) {
        d = dist
        choice = i
      }
    })
    point(choice)
  }
  if (frame.value) {
    pick(locate(frame.value, x, y)?.tag ?? -1)
    return
  }
  const a = rotating.value ? ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360 : x
  const b = rotating.value ? Math.hypot(x, y) : y
  pick(section.value?.patches.find((z) => z.x0 <= a && a < z.x1 && z.y0 <= b && b < z.y1)?.tag ?? -1)
}

let timer: number | undefined
const playing = ref(false)
function pause() {
  window.clearInterval(timer)
  playing.value = false
}
function move(i: number) {
  props.state.frame = (i + frames.value.length) % frames.value.length
}
function seek(i: number) {
  pause()
  move(i)
}
function play() {
  if (playing.value) {
    pause()
    return
  }
  playing.value = true
  timer = window.setInterval(() => move(frameIndex.value + 1), 450)
}
watch([() => props.run?.id, stale], pause)
watch(() => props.dirty, pause)
onBeforeUnmount(() => {
  pause()
  resize?.disconnect()
})
function submit() {
  pause()
  if (!blocked.value) emit('run', scanMode.value ? { ...scan.value } : undefined)
}
function exportSamples() {
  if (record.value) emit('samples')
}
const sources = computed(() => {
  const map: Record<string, string> = {
    sourceField: '励磁',
    sourceArmature: '电枢',
    sourceA: 'A 相',
    sourceB: 'B 相',
    sourceC: 'C 相',
    sourceCage: '导条峰值',
    sourceHV: '高压侧',
    sourceLV: '低压侧',
  }
  return Object.entries(map)
    .filter(([k]) => k in p.value)
    .map(([k, v]) => [v, p.value[k]] as const)
})
const label = computed(() =>
  kind.value === 'im'
    ? '定转子给定瞬时电流，未求感应电流。'
    : kind.value === 'transformer'
      ? '给定瞬时电流，未求交流损耗。'
      : '独立给定电流场，未与负载实验耦合。',
)
const descriptor = computed(() =>
  frames.value.length > 1 ? '逐角准静态' : frame.value ? '线性静磁快照' : '截面预览',
)
const number = (v: number) => Number(v.toFixed(props.digits))
</script>

<template>
  <div class="view-contents">
    <section class="stage panel magnetics" aria-label="二维磁场">
      <header class="bar">
        <div v-if="rotating" class="mode">
          <button :disabled="readonly" :aria-pressed="!scanMode" @click="state.scanning = false">
            静磁快照
          </button>
          <button :disabled="readonly" :aria-pressed="scanMode" @click="state.scanning = true">
            位置扫描
          </button>
        </div>
        <h3 v-else>窗口静磁截面</h3>
        <div class="layers">
          <label
            v-for="(title, key) in toggles"
            :key="key"
            :title="key === 'marks' ? '电流方向、极性和尺寸' : '求解后显示'"
          >
            <input type="checkbox" :checked="layers[key]" @change="toggle(key)" />{{ title }}
          </label>
        </div>
        <button v-if="running" :disabled="run?.status === 'cancelling'" @click="emit('cancel', run!.id)">
          <Square :size="14" />取消
        </button>
        <button v-else class="primary" :disabled="!!blocked" @click="submit">
          <CirclePlay :size="16" />{{ scanMode ? '开始扫描' : '计算磁场' }}
        </button>
      </header>
      <div v-if="scanMode" class="scan">
        <label
          >起角
          <input
            type="number"
            aria-label="起角"
            :value="scan.startDeg"
            :disabled="readonly"
            @input="updateScan('startDeg', $event)"
          />°</label
        >
        <label
          >终角
          <input
            type="number"
            aria-label="终角"
            :value="scan.endDeg"
            :disabled="readonly"
            @input="updateScan('endDeg', $event)"
          />°</label
        >
        <label
          >步长
          <input
            type="number"
            aria-label="机械角步长"
            :value="scan.stepDeg"
            :disabled="readonly"
            @input="updateScan('stepDeg', $event)"
          />°</label
        >
        <label
          ><input
            type="checkbox"
            :checked="scan.includeEnd"
            :disabled="readonly"
            @change="updateScan('includeEnd', $event)"
          />整步到达时含终点</label
        >
        <b v-if="planned?.angles"
          >{{ scan.stepDeg > 0 ? '逆时针' : '顺时针' }} · {{ planned.angles.length }} 帧 · 固定电流</b
        >
      </div>
      <div v-if="planned?.error" class="warning">{{ planned.error }}</div>
      <div
        v-if="running || stale || run?.status === 'failed' || run?.status === 'cancelled' || dirty"
        class="notice"
        role="status"
      >
        <template v-if="running"
          ><RotateCw :size="15" />{{
            run?.status === 'cancelling' ? '正在取消' : run?.progress?.stage || '正在准备'
          }}
          <span v-if="run?.progress?.total"
            >{{ run.progress.done }} / {{ run.progress.total }}</span
          ></template
        >
        <template v-else-if="stale"
          >当前方案与上次计算不同。请重新求解，或从“计算与对照”回看原结果。</template
        >
        <template v-else-if="dirty">当前为草稿。请修正提示并在右栏提交参数，再计算磁场。</template>
        <template v-else-if="run?.status === 'failed'"
          >{{ run.error?.message }} {{ run.error?.remedy }}</template
        >
        <template v-else>任务已取消，未完成帧不参与读数。</template>
      </div>
      <div class="plot">
        <div class="board" ref="box">
          <canvas
            v-show="section"
            ref="canvas"
            aria-label="二维截面。点选区域查看材料和激励，也可用区域列表定位。"
            @click="pickCanvas"
          ></canvas>
          <div v-if="cursor" class="cursor" :style="cursor"></div>
          <div v-if="section" class="title">
            <strong>{{ descriptor }}</strong>
            <span v-if="rotating">机械角 {{ number(p.angleDeg) }}°</span>
            <span v-if="frame?.electricalDeg !== undefined">电角 {{ number(frame.electricalDeg) }}°</span>
          </div>
          <div v-if="!section" class="invalid">
            <TriangleAlert :size="26" /><b>截面需要修正</b>{{ preview.error }}
          </div>
          <div
            v-if="quality && layers.cloud && quality.max > 0"
            class="legend"
            :title="'原始 |B|，面积截断 ' + (quality.fraction * 100).toFixed(3) + '%'"
          >
            <b>|B| / T</b>
            <div class="ramp">
              <div :style="{ background: 'linear-gradient(to top,' + scaleColors.join(',') + ')' }"></div>
              <span v-for="i in [4, 3, 2, 1, 0]" :key="i">{{ number((layers.cap * i) / 4) }}</span>
            </div>
            <span>单元值</span>
          </div>
          <div v-if="quality && quality.max === 0" class="zero">零场 · |B| = 0 T</div>
          <div v-if="section" class="axes" aria-hidden="true">
            <svg width="53" height="48" viewBox="0 0 53 48">
              <path
                d="M10 6V36H42M6 11L10 5L14 11M36 32L42 36L36 40"
                fill="none"
                stroke="currentColor"
                stroke-width="1.3"
              />
              <text x="17" y="12" fill="currentColor">+y</text>
              <text x="36" y="27" fill="currentColor">+x</text>
            </svg>
          </div>
        </div>
        <div class="metrics">
          <template v-if="record && frame">
            <Readout
              :record="record"
              :frame="frame"
              :kind="kind"
              :input="frameInput"
              :state="state"
              :digits="digits"
              :sample-index="sampleIndex"
              @point="point"
              @export="exportSamples"
            />
          </template>
          <template v-else-if="frame">
            <p>采样定义无效。</p>
            <button @click="state.path = undefined">恢复默认路径</button>
          </template>
          <template v-else>
            <h3><ScanLine :size="17" /> 截面检查</h3>
            <div v-if="section" class="pass"><Check :size="15" />尺寸、材料与绕组已核对</div>
            <div v-else class="warning">{{ preview.error }}</div>
            <dl v-if="section">
              <template v-if="rotating">
                <dt>磁极 / 电枢槽</dt>
                <dd>{{ p.poles }} 极 · {{ p.slots }} 槽</dd>
                <dt>工作气隙</dt>
                <dd>{{ number(p.boreR - p.rotorR) }} mm</dd>
                <dt>中线半径</dt>
                <dd>{{ number((p.boreR + p.rotorR) / 2) }} mm</dd>
                <template v-if="kind === 'im'"
                  ><dt>导条数</dt>
                  <dd>{{ p.rotorSlots }}</dd></template
                >
              </template>
              <template v-else>
                <dt>单个窗口</dt>
                <dd>{{ p.windowWidth }} × {{ p.windowHeight }} mm</dd>
                <dt>回磁柱截面</dt>
                <dd>2 × {{ number(p.stack * p.returnWidth) }} mm²</dd>
                <dt>主绝缘</dt>
                <dd>{{ p.insulation }} mm</dd>
              </template>
              <dt>叠厚</dt>
              <dd>{{ p.stack }} mm</dd>
              <dt>外边界</dt>
              <dd>A<sub>z</sub> = 0</dd>
              <dt>网格加密</dt>
              <dd>× {{ p.refinement }}</dd>
            </dl>
            <h4>给定电流</h4>
            <dl>
              <template v-for="[name, value] of sources" :key="name">
                <dt>{{ name }}</dt>
                <dd>{{ value }} A</dd>
              </template>
            </dl>
            <div class="key">
              <span><i style="background: #b4cee5"></i>铁芯</span>
              <span><i style="background: #f8b45c"></i>导体</span>
              <span><i style="background: #5bdfce"></i>{{ rotating ? '气隙' : '绝缘' }}</span>
            </div>
            <p>⊙ 出纸面　⊗ 入纸面　⊖ 零电流</p>
            <p v-if="rotating">从 +z 观察，逆时针为正。</p>
            <p v-if="kind === 'im'">导条按正弦分布，初相 {{ p.cagePhaseDeg }}°。</p>
            <p v-if="!rotating">内层低压，外层高压。左右两边电流方向相反。</p>
            <p>{{ label }}</p>
          </template>
        </div>
      </div>
      <div v-if="frames.length > 1" class="playback">
        <button class="icon" aria-label="上一帧" @click="seek(frameIndex - 1)">
          <ChevronLeft :size="17" />
        </button>
        <button class="icon" :aria-label="playing ? '暂停' : '播放'" @click="play">
          <Pause v-if="playing" :size="16" /><Play v-else :size="16" />
        </button>
        <button class="icon" aria-label="下一帧" @click="seek(frameIndex + 1)">
          <ChevronRight :size="17" />
        </button>
        <input
          type="range"
          min="0"
          :max="frames.length - 1"
          aria-label="扫描帧"
          step="1"
          :value="frameIndex"
          @input="seek(+($event.target as HTMLInputElement).value)"
        />
        <span
          >{{ frameIndex + 1 }} / {{ frames.length }} 帧 · 机械角 {{ number(frame.angleDeg!) }}° ·
          非时间轴</span
        >
      </div>
      <footer>
        <Clock3 :size="14" />
        <template v-if="frame">
          <span>{{ frame.tags.length.toLocaleString() }} 单元</span>
          <span>{{ frame.reused ? '复用分解' : '完整求解' }} {{ frame.durationMs.toFixed(1) }} ms</span>
          <span>残差 {{ frame.residual.toExponential(2) }}</span>
          <label
            >锁定色阶 0 –
            <input
              type="number"
              min="0.001"
              step=".1"
              aria-label="色阶上限"
              :value="layers.cap"
              @change="setCap"
            />
            T</label
          >
          <button class="fit" title="根据当前峰值重设色阶，并沿用至后续计算" @click="fitScale(quality!.max)">
            适应
          </button>
          <span :class="{ clip: quality!.fraction > 0 }"
            >截断面积 {{ (quality!.fraction * 100).toFixed(2) }}%</span
          >
        </template>
        <template v-else>
          <span v-if="preview.duration !== undefined">生成截面 {{ preview.duration.toFixed(2) }} ms</span>
          <span>叠厚方向 +z · 尺寸 mm</span><span>{{ label }}</span>
        </template>
      </footer>
    </section>
    <aside class="inspector">
      <div class="probe">
        <h3><SlidersHorizontal :size="16" />区域与激励</h3>
        <select
          aria-label="查询物理区域"
          :value="selected ?? -1"
          @change="pick(+($event.target as HTMLSelectElement).value)"
        >
          <option value="-1">在截面上点选或选择区域</option>
          <option v-for="(z, i) in zones" :key="i" :value="i">{{ z.label }}</option>
        </select>
        <div v-if="zone" class="probe-info">
          <p>{{ zone.id }} · μᵣ {{ zone.mu }}</p>
          <p v-if="zone.winding">轴向参考 {{ zone.direction === 1 ? '+z' : '−z' }} · {{ zone.winding }}</p>
          <p v-if="zone.winding">
            积分电流 {{ number(frame?.currents[selected] ?? zone.amp) }} A {{ frame ? '' : '（给定）' }}
          </p>
          <p v-if="frame">截面面积 {{ number(frame.areas[selected] * 1e6) }} mm²</p>
        </div>
        <p v-if="frame">{{ sources.map(([k, v]) => k + ' ' + v + ' A').join(' · ') }}。{{ label }}</p>
        <details class="source-basis">
          <summary>给定电流的参考方向</summary>
          <p>
            独立场电流按当前绕组表的首端流入为正。若对调引出端，相同给定值会对应不同的实际流向。稳态实验仍按外部端号定向。
          </p>
          <p v-for="w in input.windings" :key="w.id">
            {{ w.name }} · {{ w.terminals.join(' → ') || '给定的导条空间分布' }}
          </p>
        </details>
        <details
          class="phase-key"
          v-if="slotRows.length"
          @toggle="slotsOpen = ($event.target as HTMLDetailsElement).open"
        >
          <summary>槽号、相别与绕向 · {{ slotRows.length }} 条槽边</summary>
          <template v-if="slotsOpen">
            <p>±z 是正向通电时的绕向。实际给定电流用 ⊙ 出纸面、⊗ 入纸面、⊖ 零电流表示。</p>
            <div class="slot-list">
              <button
                v-for="s in slotRows"
                class="side"
                :key="s.tag"
                :aria-pressed="s.tag === selected"
                :title="s.coil + ' · 槽边积分电流 ' + number(s.amp) + ' A'"
                @click="pick(s.tag)"
              >
                <span>槽 {{ s.slot }} · {{ s.layer }} 层</span>
                <b>{{ s.phase ? s.phase + ' 相' : s.coil }}</b>
                <span>{{ s.turns }} 匝</span>
                <span
                  >{{ s.direction > 0 ? '+z' : '−z' }} {{ s.amp === 0 ? '⊖' : s.amp > 0 ? '⊙' : '⊗' }}</span
                >
              </button>
            </div>
          </template>
        </details>
        <p v-if="scanMode && (kind === 'sm' || kind === 'round') && p.frequency > 0">
          同步运行换算例 · {{ p.frequency }} Hz，电周期 {{ number(1000 / p.frequency) }} ms，机械一周
          {{ number((500 * p.poles) / p.frequency) }} ms。扫描仅改变机械角。
        </p>
        <details v-if="frame" class="stages">
          <summary>节点、单元与分段耗时</summary>
          <p>
            {{ frame.az.length.toLocaleString() }} 个 A<sub>z</sub> 节点 ·
            {{ frame.tags.length.toLocaleString() }} 个 B 单元
          </p>
          <dl>
            <template v-for="(ms, stage) in frame.stages" :key="stage"
              ><dt>{{ stage }}</dt>
              <dd>{{ ms.toFixed(2) }} ms</dd></template
            >
          </dl>
          <p>工作线程计时，含传输缓冲区准备。未计入主线程绘制。</p>
        </details>
      </div>
      <slot name="parameters" />
      <slot name="related" />
    </aside>
  </div>
</template>

<style scoped>
.magnetics {
  display: flex;
  flex-direction: column;
  container-type: inline-size;
}
.bar,
.scan,
.notice,
.playback,
footer,
.mode,
.layers,
.layers label,
.scan label,
h3,
.pass,
.key,
.key span {
  display: flex;
  align-items: center;
  gap: 7px;
}
.bar,
.scan,
.notice,
.playback,
footer {
  padding: 9px 12px;
  border-bottom: 1px solid var(--line);
  flex-wrap: wrap;
}
.bar,
.scan,
.notice,
.playback {
  font-size: 13px;
}
.bar {
  justify-content: space-between;
}
.mode {
  background: #eff3f8;
  padding: 3px;
  border-radius: 9px;
  gap: 0;
}
.mode button {
  border: 0;
  background: none;
  color: var(--muted);
  min-height: 29px;
}
.mode button[aria-pressed='true'] {
  background: white;
  box-shadow: 0 1px 4px #1c446122;
  color: var(--blue);
  font-weight: 600;
}
.layers {
  gap: 13px;
}
.layers label,
.scan label {
  gap: 5px;
  cursor: pointer;
}
.layers input {
  width: 14px;
  height: 14px;
}
.scan,
.notice,
.playback,
footer {
  color: var(--muted);
  background: #f7faff;
  gap: 13px;
}
.scan input[type='number'],
footer input {
  min-height: 26px;
  width: 64px;
  padding: 2px 4px;
}
.scan b {
  font-weight: 500;
  color: var(--blue);
}
.notice,
.warning {
  background: #fff6e4;
  color: #8e4600;
}
.warning {
  padding: 7px 12px;
}
.plot {
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(236px, 28%, 315px);
  min-height: 316px;
  flex: 1;
}
.board {
  position: relative;
  overflow: hidden;
  background-color: #f8fbff;
  background-image: radial-gradient(#d6e0ee 0.85px, transparent 1px);
  background-size: 15px 15px;
}
canvas {
  position: absolute;
  inset: 0;
  height: 100%;
  width: 100%;
  cursor: crosshair;
}
.title,
.zero,
.axes,
.legend,
.invalid,
.cursor {
  position: absolute;
  pointer-events: none;
}
.title {
  left: 13px;
  top: 9px;
  font-size: 12px;
  color: var(--muted);
  display: flex;
  align-items: center;
  gap: 10px;
}
.title strong {
  font-size: 13px;
  color: var(--ink);
}
.zero {
  top: 40px;
  left: 13px;
  color: var(--good);
}
.axes {
  left: 10px;
  bottom: 6px;
  color: #4f6b8c;
  font-size: 11px;
}
.invalid {
  inset: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 9px;
  color: var(--danger);
  padding: 25px;
}
.cursor {
  border: 3px solid white;
  background: #e96b00;
  box-shadow: 0 0 0 2px #102d52;
  border-radius: 100%;
  width: 12px;
  height: 12px;
  transform: translate(-50%, -50%);
}
.legend {
  right: 9px;
  top: 50%;
  transform: translateY(-50%);
  font-size: 11px;
  display: grid;
  gap: 6px;
  background: #fffffff0;
  border: 1px solid var(--line);
  box-shadow: var(--shadow);
  padding: 8px 7px;
  border-radius: 8px;
}
.ramp {
  display: grid;
  grid-template-columns: 12px auto;
  column-gap: 5px;
  height: clamp(110px, 23vh, 230px);
  align-content: space-between;
}
.ramp div {
  grid-row: 1/6;
  border-radius: 3px;
}
.metrics {
  padding: 16px;
  border-left: 1px solid var(--line);
  overflow: auto;
  font-size: 13px;
}
.metrics h3 svg,
.probe h3 svg {
  color: var(--blue);
}
.pass {
  color: var(--good);
  margin-top: 12px;
  font-size: 13px;
}
.metrics h4 {
  border-top: 1px solid var(--line);
  padding-top: 14px;
}
dl {
  display: grid;
  grid-template-columns: auto 1fr;
  row-gap: 8px;
  margin: 12px 0 16px;
}
dt,
.key,
p {
  color: var(--muted);
}
dd {
  margin: 0;
  text-align: right;
  font-weight: 600;
}
.key {
  border-top: 1px solid var(--line);
  padding: 15px 0 3px;
  gap: 16px;
}
.key i {
  width: 11px;
  height: 11px;
  border-radius: 3px;
}
p {
  font-size: 12px;
  margin-top: 7px;
  line-height: 1.65;
}
.playback,
footer {
  border-top: 1px solid var(--line);
  border-bottom: none;
}
.playback input {
  flex: 1;
}
.playback {
  gap: 5px;
}
.playback span {
  margin-left: 10px;
}
footer {
  font-size: 12px;
  padding: 7px 12px;
  gap: 11px;
}
footer label {
  margin-left: auto;
}
footer input {
  width: 55px;
}
.fit {
  min-height: 24px;
  padding: 2px 5px;
}
.clip {
  color: var(--accent);
}
.probe {
  padding: 14px;
  border-bottom: 1px solid var(--line);
}
.probe select {
  width: 100%;
  margin-top: 9px;
  font-size: 13px;
}
.probe-info p {
  margin: 3px 0;
}
.phase-key {
  margin-top: 7px;
  font-size: 12px;
}
.phase-key summary {
  color: var(--blue);
}
.slot-list {
  margin-top: 7px;
  max-height: min(275px, 36vh);
  overflow: auto;
  border-block: 1px solid var(--line);
}
.side {
  display: grid;
  grid-template-columns: 1.6fr 0.9fr 0.8fr 0.9fr;
  width: 100%;
  border: 0;
  min-height: 30px;
  font-size: 12px;
  padding: 4px;
  gap: 2px;
  text-align: left;
}
.side:focus-visible {
  outline-offset: -3px;
}
.side[aria-pressed='true'] {
  box-shadow: inset 3px 0 0 var(--blue);
  background: var(--soft);
  font-weight: 700;
}
.stages {
  margin-top: 8px;
  font-size: 12px;
}
.stages summary {
  color: var(--blue);
}
@container (max-width:850px) {
  .bar,
  .scan,
  footer {
    gap: 6px;
  }
  .bar,
  .scan {
    font-size: 12px;
  }
  .bar button {
    padding: 5px 7px;
  }
  .layers {
    gap: 8px;
  }
  .metrics {
    padding: 12px;
  }
  .legend {
    right: 4px;
  }
}
@container (max-width:660px) {
  .layers {
    order: 1;
    flex-basis: 100%;
    gap: 14px;
  }
  .plot {
    grid-template-columns: 1fr;
    grid-template-rows: 360px auto;
    min-height: auto;
    flex: none;
  }
  .metrics {
    border-left: none;
    border-top: 1px solid var(--line);
  }
}
</style>
