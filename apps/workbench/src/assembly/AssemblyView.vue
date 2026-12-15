<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  Box,
  Boxes,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircuitBoard,
  Eye,
  EyeOff,
  Focus,
  Folder,
  FolderOpen,
  Layers,
  LocateFixed,
  Orbit,
  RotateCcw,
  Scan,
  Scissors,
  X,
  ZoomIn,
  ZoomOut,
} from '@lucide/vue'
import type { Diagnostic, Input, Linked, Machine, Part, Selection, ViewId } from '../domain/types'
import { visiblePart } from './projection'
import { useViewport } from './useViewport'

const props = defineProps<{
  machine: Machine
  input: Input
  selection?: Selection
  linked: Linked
  state: Record<string, unknown>
  fallback: boolean
  dirty: boolean
  readonly: boolean
  issues: Diagnostic[]
  digits: number
}>()
const emit = defineEmits<{
  select: [selection: Selection | undefined]
  navigate: [view: ViewId]
  graphics: [mode: 'webgl' | 'ortho']
}>()
const tree = ref<HTMLElement>()
const parts = computed(() => new Map(props.machine.parts.map((p) => [p.id, p])))
const groups = computed(() => {
  const buckets = new Map<string, Part[]>()
  for (const part of props.machine.parts) {
    const group = buckets.get(part.group) ?? []
    group.push(part)
    buckets.set(part.group, group)
  }
  return Array.from(buckets, ([name, items]) => ({ name, items }))
})
const selected = computed(() => {
  if (!props.selection) return []
  const ids = props.selection.kind === 'part' ? [props.selection.id] : props.linked.parts
  return ids.filter((id) => parts.value.has(id))
})
const chosen = computed(() => parts.value.get(selected.value[0]))
const winding = computed(() => props.input.windings.find((w) => w.partId === chosen.value?.id))
const {
  view,
  mode,
  canvas,
  viewport,
  epoch,
  ready,
  error,
  warning,
  steps,
  label,
  axes,
  traces,
  reset,
  fit,
  zoom,
  rotate,
  step,
  keyboard,
  down,
  move,
  up,
  fallback,
} = useViewport(props, selected, choose, (mode) => emit('graphics', mode))
const invisible = computed(() => selected.value.filter((id) => !visiblePart(view.value, id)))
const trace = computed(() => traces.value.get(chosen.value?.id ?? ''))
const restoring = computed(() => invisible.value.length > 0 && view.value.reveal)
const treeSelected = computed(() => new Set(selected.value))
const viewCount = computed(() => props.machine.parts.filter((p) => visiblePart(view.value, p.id)).length)
const isolateActive = computed(() => view.value.isolated.length > 0)
const hasHidden = computed(() => view.value.hidden.length > 0 || isolateActive.value)

function choose(id?: string) {
  view.value.trace = ''
  view.value.reveal = Boolean(id)
  if (!id) fit()
  emit('select', id ? { kind: 'part', id } : undefined)
}
function toggleMember(list: string[], id: string) {
  const n = list.indexOf(id)
  if (n === -1) list.push(id)
  else list.splice(n, 1)
}
function togglePart(id: string) {
  view.value.trace = ''
  const v = view.value
  if (v.isolated.length && !v.isolated.includes(id)) {
    v.isolated.push(id)
    v.hidden = v.hidden.filter((k) => k !== id)
  } else toggleMember(v.hidden, id)
  if (selected.value.includes(id)) {
    v.focus = false
    v.reveal = false
  }
}
function isolate() {
  view.value.trace = ''
  if (isolateActive.value) {
    view.value.isolated = []
    fit()
    return
  }
  view.value.isolated = [...selected.value]
  view.value.hidden = view.value.hidden.filter((id) => !selected.value.includes(id))
  fit()
}
function restoreAll() {
  view.value.trace = ''
  view.value.hidden = []
  view.value.isolated = []
  view.value.reveal = false
  fit()
}
function focusPart() {
  if (view.value.focus) fit()
  else Object.assign(view.value, { focus: true, reveal: true, zoom: 1, panX: 0, panY: 0 })
}
function axisView() {
  fit()
  Object.assign(view.value, { yaw: 0, pitch: 0 })
}
function traceCoil() {
  fit()
  view.value.trace = view.value.trace ? '' : (trace.value ?? '')
}
function orientCut() {
  const yaw = (view.value.yaw * Math.PI) / 180
  const eye = { x: Math.sin(yaw), y: view.value.pitch, z: Math.cos(yaw) }
  if (view.value.cut) view.value.reverse = eye[view.value.cut] < 0
}
watch(() => view.value.cut, orientCut, { flush: 'sync' })
watch(
  selected,
  async (ids, previous) => {
    if (!ids.length) {
      view.value.focus = false
      view.value.trace = ''
      return
    }
    const group = parts.value.get(ids[0])!.group
    view.value.collapsed = view.value.collapsed.filter((name) => name !== group)
    if (previous && previous.join() !== ids.join()) {
      view.value.trace = ''
      view.value.reveal = true
      view.value.panX = 0
      view.value.panY = 0
    }
    await nextTick()
    const item = tree.value?.querySelector('.current')
    if (item && tree.value) {
      const bounds = tree.value.getBoundingClientRect(),
        row = item.getBoundingClientRect()
      if (row.top < bounds.top || row.bottom > bounds.bottom) item.scrollIntoView({ block: 'nearest' })
    }
  },
  { immediate: true },
)
</script>

<template>
  <div class="view-contents">
    <section class="stage assembly" ref="viewport" aria-label="装配视口">
      <div class="floor" aria-hidden="true"></div>
      <canvas
        ref="canvas"
        :key="epoch"
        :class="{ ready: ready && !error }"
        tabindex="0"
        :data-mode="mode"
        :data-ready="ready"
        :data-explode="view.explode"
        aria-label="装配模型，方向键旋转，Shift 加方向键平移，加减缩放，方括号拆装，Home 复位，Escape 清除选择"
        @keydown="keyboard"
        @wheel.prevent="zoom($event.deltaY > 0 ? 1 / 1.12 : 1.12)"
        @pointerdown="down"
        @pointermove="move"
        @pointerup="up"
        @pointercancel="up"
        @webglcontextlost.prevent="fallback"
      />
      <div class="heading">
        <strong>{{ machine.name }}</strong>
        <span
          ><Box :size="14" />{{ mode === 'ortho' ? '软件正投影' : '三维装配' }} ·
          {{
            view.trace ? '线圈 ' + view.trace : viewCount + ' / ' + machine.parts.length + ' 件可见'
          }}</span
        >
      </div>
      <div class="toolbox" aria-label="相机与剖切">
        <button class="quiet icon" title="适合窗口" aria-label="适合窗口" @click="fit"><Scan /></button>
        <button class="quiet icon" title="正视图，沿 +Z 观察" aria-label="正视图" @click="axisView">
          <Box />
        </button>
        <button class="quiet icon" title="转动视角" aria-label="转动视角" @click="rotate(-30, 0)">
          <Orbit />
        </button>
        <button class="quiet icon" title="放大" aria-label="放大" @click="zoom(1.2)"><ZoomIn /></button>
        <button class="quiet icon" title="缩小" aria-label="缩小" @click="zoom(1 / 1.2)">
          <ZoomOut />
        </button>
        <button
          class="quiet icon"
          :class="{ active: view.cut }"
          title="移动剖切面"
          aria-label="剖切"
          :aria-pressed="!!view.cut"
          @click="view.cut = view.cut ? '' : 'x'"
        >
          <Scissors />
        </button>
      </div>
      <div v-if="view.cut" class="slice">
        <div>
          <strong>显示剖切</strong
          ><button class="quiet icon" aria-label="关闭剖切" @click="view.cut = ''"><X /></button>
        </div>
        <div>
          <select v-model="view.cut" aria-label="剖切法向">
            <option value="x">X 方向</option>
            <option value="y">Y 方向</option>
            <option value="z">Z 方向</option>
          </select>
          <button :class="{ active: view.reverse }" @click="view.reverse = !view.reverse">反向</button>
        </div>
        <label
          >位置
          <input type="range" aria-label="剖切位置" min="-50" max="50" v-model.number="view.offset" />
          {{ view.offset }}%</label
        >
        <small>仅裁切装配外观，磁场区域不变。</small>
      </div>
      <div
        v-if="label && chosen && !error"
        class="leader"
        aria-hidden="true"
        :style="{ left: label.x + 'px', top: label.y + 'px' }"
      >
        <svg width="2" height="2">
          <line :x2="label.dx" :y2="label.dy" />
          <circle r="4" />
        </svg>
        <span
          :style="{
            left: label.dx + 'px',
            top: label.dy + 'px',
            transform: 'translate(' + (label.dx > 0 ? '0' : '-100%') + ',-50%)',
          }"
          >{{ chosen.name }}</span
        >
      </div>
      <div class="hint" role="status">
        <span v-if="error" class="failure">{{ error }}。仍可查阅部件清单。</span>
        <span v-else-if="!ready">正在建立教学装配…</span>
        <span v-else-if="view.trace"
          >高亮线圈及两端所接的相邻换向片 <button @click="traceCoil">退出追踪</button></span
        >
        <span v-else-if="restoring"
          >正在临时显现隐藏件 <button @click="view.reveal = false">恢复原状</button></span
        >
        <span v-else-if="!viewCount">部件已全部隐藏 <button @click="restoreAll">全部显示</button></span>
        <span v-else-if="chosen && view.reveal"
          >定位中 · 其余部件半透明 <button @click="view.reveal = false">恢复外观</button></span
        >
        <span v-else-if="selection?.kind === 'part' && !chosen">当前修订缺少所选部件，请重新定位。</span>
        <span v-else-if="warning">{{ warning }}</span>
      </div>
      <svg class="axes" viewBox="-42 -42 84 84" aria-label="模型坐标轴">
        <g v-for="axis in axes" :key="axis.name">
          <line x1="0" y1="0" :x2="axis.x" :y2="axis.y" :stroke="axis.color" stroke-width="2" />
          <text :x="axis.x * 1.35" :y="axis.y * 1.35 + 4" :fill="axis.color" text-anchor="middle">
            {{ axis.name }}
          </text>
        </g>
      </svg>
      <div class="explode">
        <button
          class="quiet icon"
          aria-label="上一步复原"
          :disabled="view.explode <= 0"
          @click="step(-1)"
        >
          <ChevronLeft />
        </button>
        <button class="quiet" @click="view.explode = 0">装配</button>
        <input
          type="range"
          aria-label="展开比例"
          min="0"
          max="1"
          step="0.005"
          v-model.number="view.explode"
        />
        <button class="quiet" @click="view.explode = 1">展开</button>
        <button
          class="quiet icon"
          aria-label="下一步拆装"
          :disabled="view.explode >= 1"
          @click="step(1)"
        >
          <ChevronRight />
        </button>
        <output>{{ Math.round(view.explode * 100) }}%</output>
        <button class="quiet reset" @click="reset"><RotateCcw />复位</button>
      </div>
    </section>
    <aside class="inspector assembly-info" aria-label="装配检查">
      <header>
        <strong><Boxes :size="18" />部件树</strong>
        <button class="quiet" @click="restoreAll" :disabled="!hasHidden && !view.reveal">
          全部显示
        </button>
      </header>
      <div ref="tree" class="tree">
        <div v-for="{ name, items } in groups" :key="name">
          <button
            class="group quiet"
            :aria-expanded="!view.collapsed.includes(name)"
            @click="toggleMember(view.collapsed, name)"
          >
            <component :is="view.collapsed.includes(name) ? ChevronRight : ChevronDown" :size="15" />
            <component :is="view.collapsed.includes(name) ? Folder : FolderOpen" :size="17" />
            {{ name }}<small>{{ items.length }}</small>
          </button>
          <div v-if="!view.collapsed.includes(name)" class="items">
            <div
              v-for="part in items"
              :key="part.id"
              class="row"
              :class="{ current: treeSelected.has(part.id), muted: !visiblePart(view, part.id) }"
            >
              <button
                class="quiet part"
                :data-part="part.id"
                :aria-pressed="treeSelected.has(part.id)"
                :title="part.name + ' · ' + part.role"
                @click="choose(part.id)"
              >
                <Box :size="15" />{{ part.name }}
              </button>
              <button
                class="quiet icon eye"
                :title="visiblePart(view, part.id) ? '隐藏' : '显示'"
                :aria-label="(visiblePart(view, part.id) ? '隐藏' : '显示') + part.name"
                @click="togglePart(part.id)"
              >
                <component :is="visiblePart(view, part.id) ? Eye : EyeOff" :size="16" />
              </button>
            </div>
          </div>
        </div>
      </div>
      <section class="detail" aria-live="polite">
        <template v-if="chosen">
          <div class="title">
            <strong>{{ chosen.name }}</strong>
            <small>{{ chosen.rotating ? '随轴旋转' : '静止' }}</small>
            <button class="quiet icon" aria-label="清除选择" @click="choose()"><X :size="16" /></button>
          </div>
          <p>{{ chosen.role }}</p>
          <div class="actions">
            <button :class="{ active: view.focus }" @click="focusPart"><Focus />聚焦</button>
            <button :class="{ active: isolateActive }" @click="isolate">
              <Layers />{{ isolateActive ? '还原' : '隔离' }}
            </button>
            <button @click="togglePart(chosen.id)">
              <EyeOff />{{ visiblePart(view, chosen.id) ? '隐藏' : '显示' }}
            </button>
          </div>
          <button v-if="invisible.length && !view.reveal" class="jump" @click="view.reveal = true">
            <LocateFixed />临时显现
          </button>
          <button v-if="trace" class="jump" :class="{ active: view.trace }" @click="traceCoil">
            <LocateFixed />{{ view.trace ? '退出追踪' : '追踪线圈 ' + trace }}
          </button>
          <details>
            <summary>装配基准{{ winding ? '与绕组' : '' }}</summary>
            <p>
              {{ chosen.id }} ·
              {{ chosen.order ? '拆装顺序 ' + chosen.order + ' / ' + steps : '未声明独立拆装轨迹' }}
            </p>
            <p v-if="chosen.parentId">上级 {{ parts.get(chosen.parentId)?.name }}</p>
            <p v-if="machine.dimensional">
              锚点 ({{ chosen.anchor.map((v) => Number(v.toFixed(digits))).join('，') }})
              {{ machine.frame === 'Z_UP_MM' ? 'mm' : 'm' }}
            </p>
            <p>拆装轨迹仅用于空间辨识。</p>
            <template v-if="winding">
              <p>
                {{ winding.name }} · {{ winding.turns }} 匝 · {{ winding.sign === 1 ? '正向' : '反向' }}
                {{ winding.terminals.join(' → ') }}
              </p>
              <p>{{ winding.verified ? winding.note : '端部拓扑未经核验，仅示出位置。' }}</p>
              <table v-if="winding.sides?.length">
                <thead>
                  <tr>
                    <th>线圈</th>
                    <th>槽号</th>
                    <th>层</th>
                    <th>轴向</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="s in winding.sides" :key="s.slot + '-' + s.layer">
                    <td>{{ s.coil }}</td>
                    <td>{{ s.slot }}</td>
                    <td>{{ s.layer }}</td>
                    <td>{{ s.sign * winding.sign > 0 ? '⊙ +Z' : '⊗ −Z' }}</td>
                  </tr>
                </tbody>
              </table>
            </template>
          </details>
          <button class="jump primary" @click="emit('navigate', 'electrical')">
            <CircuitBoard />查看电气解释
          </button>
        </template>
        <template v-else>
          <strong>观察装配</strong>
          <p>
            点选零件或部件树条目，查看结构作用和电气关联。拖动旋转，滚轮缩放，按住 Shift 拖动可平移。
          </p>
          <p>方向键旋转，Shift 加方向键平移，+ / − 缩放，Home 复位。拆装轨迹仅用于空间辨识。</p>
        </template>
      </section>
      <slot name="related" />
    </aside>
  </div>
</template>
<style scoped src="./assembly.css"></style>
