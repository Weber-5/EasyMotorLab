<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Cable, CheckCircle2, CircleAlert, Unplug, Undo2, RotateCcw } from '@lucide/vue'
import type { Machine, Input, Wire, Selection } from '../domain/types'
import { benchNetwork, canonicalNodes, inspectWiring } from './wiring'

const props = defineProps<{ machine: Machine; input: Input; readonly: boolean }>()
const emit = defineEmits<{ wires: [Wire[]]; select: [Selection] }>()
const net = computed(() => benchNetwork(props.machine.family, props.input.params, props.machine.ports))
const errors = computed(() => inspectWiring(net.value, props.input.wires))
const nodes = computed(() => canonicalNodes(props.input.wires))
const active = ref('')
const target = ref('')
const undo = ref<Wire[][]>([])
const selected = computed(() => net.value.ports.find((p) => p.id === active.value))
const invalid = computed(() => new Set(errors.value.flatMap((e) => e.ports)))
const connected = computed(() =>
  props.input.wires.some((w) => w.includes(active.value) && w.includes(target.value)),
)
const free = computed(() => net.value.ports.filter((p) => !nodes.value.some((node) => node.includes(p.id))))
const port = (id: string) => net.value.ports.find((p) => p.id === id)
const describe = (id: string) => {
  const p = port(id)
  return p
    ? [p.id, p.name, p.polarity, p.direction, p.side, p.windingId].filter(Boolean).join(' · ')
    : id + ' · 端口不适用'
}
function choose(id: string) {
  active.value = id
  if (props.machine.ports.some((p) => p.id === id)) emit('select', { kind: 'port', id })
}
function change(wires: Wire[]) {
  if (props.readonly) return
  undo.value.push(props.input.wires.map(([a, b]) => [a, b]))
  emit('wires', wires)
}
function restore() {
  const old = undo.value.pop()
  if (!props.readonly && old) emit('wires', old)
}
function connect() {
  const a = active.value,
    b = target.value
  if (!a || !b || a === b || connected.value) return
  change([...props.input.wires, [a, b]])
  target.value = ''
}
watch(
  () => [props.machine.id, props.readonly, JSON.stringify(net.value.wires)].join('|'),
  () => {
    active.value = net.value.ports[0].id
    target.value = ''
    undo.value = []
  },
  { immediate: true },
)
</script>

<template>
  <section class="wiring panel" aria-label="虚拟接线">
    <header>
      <strong><Cable :size="18" /> 虚拟接线</strong>
      <span>{{ net.method }}</span>
      <button :disabled="readonly || !undo.length" @click="restore"><Undo2 :size="15" /> 撤销接线</button>
      <button :disabled="readonly" @click="change(net.wires)"><RotateCcw :size="15" /> 恢复指导接线</button>
    </header>
    <form class="edit" @submit.prevent="connect">
      <label
        >起点
        <select :value="active" @change="choose(($event.target as HTMLSelectElement).value)">
          <option v-for="p in net.ports" :key="p.id" :value="p.id">
            {{ p.id }} · {{ p.name }} {{ p.polarity }}
          </option>
        </select>
      </label>
      <label
        >终点
        <select v-model="target" :disabled="readonly">
          <option value="">选择端子</option>
          <option v-for="p in net.ports" :key="p.id" :value="p.id" :disabled="p.id === active">
            {{ p.id }} · {{ p.name }} {{ p.polarity }}
          </option>
        </select>
      </label>
      <button class="primary" :disabled="readonly || !target || active === target || connected">
        连接端子
      </button>
    </form>
    <div class="info" aria-live="polite">
      {{ selected ? describe(active) : '选择端子查看参考方向' }}
      <span v-if="net.open.includes(active)"> · 规定开路</span>
      <span v-if="connected"> · 已有直连导线</span>
    </div>
    <div v-if="errors.length" class="alerts" role="alert">
      <strong><CircleAlert :size="16" /> {{ errors.length }} 项接线问题</strong>
      <button v-for="(e, i) of errors" :key="i" @click="choose(e.ports[0])">{{ e.message }}</button>
    </div>
    <div v-else class="ok">
      <CheckCircle2 :size="16" /> 接线检查通过 · {{ nodes.length }} 个节点 · {{ input.wires.length }} 条连接
    </div>
    <div class="board">
      <div>
        <h4>{{ machine.family === 'tx' ? '公共节点' : '公共节点与机械连接' }}</h4>
        <div class="row" v-for="(node, i) in nodes" :key="i">
          <small>{{ port(node[0])?.kind === 'mechanical' ? '轴' : 'N' }}{{ i + 1 }}</small>
          <div class="bus">
            <button
              v-for="id of node"
              :key="id"
              :title="describe(id)"
              :aria-label="describe(id)"
              :class="{ active: id === active, bad: invalid.has(id) }"
              @click="choose(id)"
            >
              <i />{{ id }}
            </button>
          </div>
        </div>
        <div class="row" v-for="p of free" :key="p.id">
          <small>{{ net.open.includes(p.id) ? '开路' : '待接' }}</small>
          <button :class="{ active: p.id === active, bad: invalid.has(p.id) }" @click="choose(p.id)">
            {{ p.id }} · {{ p.name }}
          </button>
        </div>
        <h4>支路与耦合</h4>
        <div class="branch" v-for="b of net.branches" :key="b.name">
          {{ b.name }} <b>{{ b.terminals.join(b.kind === 'coupling' ? ' ⇢ ' : ' → ') }}</b>
          <small v-if="b.kind === 'coupling'">无电气连接</small>
        </div>
      </div>
      <div>
        <h4>连接清单</h4>
        <div class="link" v-for="([a, b], i) in input.wires" :key="i">
          <button :class="{ active: a === active }" :title="describe(a)" @click="choose(a)">{{ a }}</button>
          <i />
          <button :class="{ active: b === active }" :title="describe(b)" @click="choose(b)">{{ b }}</button>
          <button
            class="quiet"
            :aria-label="'断开 ' + a + ' 与 ' + b"
            :disabled="readonly"
            @click="change(input.wires.filter((_, j) => j !== i))"
          >
            <Unplug :size="14" /> 断开
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.wiring {
  padding: 14px;
  font-size: 13px;
  color: var(--ink);
  container-type: inline-size;
}
header,
strong,
.edit,
.row,
.link,
.branch,
.ok {
  display: flex;
  align-items: center;
  gap: 8px;
}
header {
  flex-wrap: wrap;
}
header span {
  margin-right: auto;
  color: var(--muted);
}
strong {
  font-size: 15px;
}
.edit {
  margin: 12px 0;
  flex-wrap: wrap;
}
.edit label {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  white-space: nowrap;
}
select {
  flex: 1;
  max-width: 100%;
  min-width: 150px;
}
.info {
  padding: 10px;
  background: var(--soft);
  border-radius: 7px;
}
.alerts,
.ok {
  margin-top: 8px;
  padding: 8px;
  color: var(--good);
}
.alerts,
.bad {
  color: var(--danger);
}
.alerts {
  background: #fff3f0;
  border-radius: 7px;
}
.alerts button {
  color: inherit;
  border: 0;
  background: none;
  display: block;
  text-align: left;
}
.board {
  display: grid;
  grid-template-columns: 1fr minmax(230px, 34%);
  gap: 22px;
}
h4 {
  margin: 12px 0 8px;
}
.row,
.link,
.branch {
  padding: 4px 0;
  border-top: 1px solid var(--line);
}
.branch {
  flex-wrap: wrap;
}
small {
  color: var(--muted);
  min-width: 34px;
  text-align: center;
}
.bus {
  display: flex;
  position: relative;
  flex-wrap: wrap;
  gap: 6px 14px;
}
.bus button {
  position: relative;
  gap: 5px;
}
.bus i {
  height: 9px;
  width: 9px;
  border: 2px solid currentColor;
  border-radius: 50%;
}
.bus button + button:before {
  content: '';
  position: absolute;
  width: 14px;
  left: -15px;
  height: 2px;
  background: #8098b6;
}
.bad {
  border: 1px dashed var(--danger);
}
.link button {
  min-width: 62px;
}
.link i {
  flex: 1;
  height: 2px;
  background: #8098b6;
}
@container (max-width:640px) {
  .board {
    grid-template-columns: 1fr;
  }
}
</style>
