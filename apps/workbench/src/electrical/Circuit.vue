<script setup lang="ts">
import { computed } from 'vue'
import type { Linked, Params, SectionKind, Selection, SteadyResult } from '../domain/types'
import { operatingReactance } from './frequency'

const props = defineProps<{
  kind: SectionKind
  params: Params
  linked: Linked
  state: Record<string, any>
  digits: number
  result?: SteadyResult
  selection?: Selection
}>()
const emit = defineEmits<{ select: [Selection] }>()
const dc = computed(() => props.kind === 'dc')
const tx = computed(() => props.kind === 'transformer')
const im = computed(() => props.kind === 'im')
const hv = computed(() => props.params.supply === 'hv')
const shunt = computed(() => dc.value && props.params.excitation === 'shunt')
const split = computed(() => props.state.split !== false)
const network = computed(() => tx.value || im.value)
const title = computed(
  () =>
    ({
      dc: shunt.value ? '并励直流机' : '他励直流机',
      sm: '凸极双反应',
      round: '隐极单电抗',
      im: '每相 T 形等效',
      transformer: '折至' + (hv.value ? '高压侧' : '低压侧'),
    })[props.kind],
)
const formula = computed(
  () =>
    ({
      dc: 'Uₐ = Eₐ + RₐIₐ + U刷对',
      sm: 'U = E₀ + RₐI + jXd Id + jXq Iq',
      round: 'U = E₀ + RₐI + jXs I',
      im: 'U₁ = Vg + (R₁ + jX₁) I₁',
      transformer: 'Vm = U₂′ + (R₂′ + jX₂′) I₂′',
    })[props.kind],
)
const description = computed(() => {
  if (dc.value)
    return shunt.value
      ? '电枢与励磁跨接同一电源，支路电流分别计量。'
      : '电枢与励磁电源相互独立，通过主磁通发生耦合。'
  if (!network.value)
    return props.kind === 'round'
      ? '定子采用单同步电抗，独立直流励磁仅与定子磁耦合。'
      : '菱形表示 d、q 轴压降。转子励磁回路与定子电气隔离。'
  if (im.value)
    return split.value
      ? 'R₂′ 表示转子耗散。Rcvt 表示机械转换，没有外接端子。'
      : '转子总等效电阻包含转子耗散与机械功率转换。'
  return 'H1 与 X1 为同名端。图中二次绕组与负载已折算，实际两侧电气隔离。'
})
type SymbolKind = 'resistor' | 'inductor' | 'source' | 'drop' | 'brush' | 'open'
interface Symbol {
  id: string
  x: number
  y: number
  label: string
  shape: SymbolKind
  vertical: boolean
  info: string
}
const symbols = computed(() => {
  const s: Symbol[] = []
  function add(
    id: string,
    x: number,
    y: number,
    label: string,
    shape: SymbolKind,
    info: string,
    vertical = false,
  ) {
    s.push({ id, x, y, label, shape, info, vertical })
  }
  if (!network.value) {
    add('ra', 124, 64, 'Rₐ', 'resistor', dc.value ? '电枢绕组电阻' : '定子每相电阻')
    if (dc.value) add('brush', 253, 64, '刷对', 'brush', '两只电刷接触面的总压降')
    else if (props.kind === 'round') add('xs', 242, 64, 'jXs', 'inductor', '每相同步电抗')
    else {
      add('xd', 215, 64, 'jXd Id', 'drop', '极中心磁路产生的直轴压降')
      add('xq', 304, 64, 'jXq Iq', 'drop', '极间磁路产生的交轴压降')
    }
    add('emf', 377, 109, dc.value ? 'Eₐ' : 'E₀', 'source', '磁场与运动耦合产生的电势', true)
    add('rf', 155, 238, 'Rf', 'resistor', '励磁绕组电阻')
    add('lf', 292, 238, 'Lf', 'inductor', '励磁绕组储能，稳态感应压降为零')
  } else {
    const main = im.value ? '1' : hv.value ? 'Hv' : 'Lv'
    const other = im.value ? '2' : hv.value ? 'Lv' : 'Hv'
    add('r' + main, 96, 85, 'R₁', 'resistor', '供电侧绕组电阻')
    add('x' + main, 161, 85, 'jX₁', 'inductor', '供电绕组漏抗')
    add('rfe', 144, 192, 'Rfe', 'resistor', '铁芯损耗的并联等值', true)
    add('xm', 230, 192, 'jXm', 'inductor', '主磁路的并联励磁电抗', true)
    if (im.value) {
      add('x2', 280, 85, 'jX₂′', 'inductor', '折算至定子的转子漏抗')
      const open = props.result?.values.slip === 0
      add(
        'r2',
        347,
        145,
        split.value ? 'R₂′' : 'R₂′/s',
        !split.value && open ? 'open' : 'resistor',
        '折算至定子侧的实际转子电阻',
        true,
      )
      if (split.value)
        add(
          'rcvt',
          347,
          225,
          open ? '开路' : 'Rcvt',
          open ? 'open' : 'resistor',
          '机械转换功率等值，无实体电阻',
          true,
        )
    } else {
      add('r' + other, 271, 85, 'R₂′', 'resistor', '折算至一次侧的实际二次绕组电阻')
      add('x' + other, 337, 85, 'jX₂′', 'inductor', '折算至一次侧的二次漏抗')
    }
  }
  return s
})
const terminals = computed(() => {
  const pair = (x: number, top: number, bottom: number, id: string) => [
    { x, y: top, id: id + '1' },
    { x, y: bottom, id: id + '2' },
  ]
  if (im.value) return pair(34, 85, 270, 'U')
  if (tx.value)
    return [
      ...pair(34, 85, 270, hv.value ? 'H' : 'X'),
      ...pair(400, 85, 270, hv.value ? 'X' : 'H').map((p) => ({ ...p, id: p.id + '′' })),
    ]
  return [...pair(53, 64, 154, dc.value ? 'A' : 'U'), ...pair(53, 238, 304, 'F')]
})
const chosen = computed(
  () =>
    symbols.value.find((s) => s.id === props.selection?.id) ??
    symbols.value.find((s) => props.linked.elements.includes(s.id)),
)
const details = computed(() => {
  const s = chosen.value
  if (!s) return description.value
  if (tx.value) {
    const key = s.id.replace(hv.value ? 'Hv' : 'Lv', '1').replace(hv.value ? 'Lv' : 'Hv', '2') + 'Ref'
    const referred = props.result?.values[key]
    return (
      s.label +
      '　' +
      s.info +
      (referred == null ? '' : ' · 供电侧等值 ' + referred.toFixed(props.digits) + ' Ω')
    )
  }
  if (im.value && !split.value && s.id === 'r2') {
    const r = props.result?.values.rotorResistance
    return (
      '转子总等效电阻' +
      (r == null ? (props.result ? ' · 开路极限' : '') : ' · ' + r.toFixed(props.digits) + ' Ω')
    )
  }
  const reactance = operatingReactance(props.params, s.id)
  if (reactance !== undefined) {
    const { frequency, baseFrequency } = props.params
    const basis = frequency === baseFrequency ? '' : `（基准 ${baseFrequency} Hz · ${props.params[s.id]} Ω）`
    return `${s.label}　${s.info} · ${frequency} Hz · ${reactance.toFixed(props.digits)} Ω${basis}`
  }
  const value = s.id === 'rcvt' || s.id === 'emf' ? props.result?.values[s.id] : props.params[s.id]
  const unit = ['brush', 'emf'].includes(s.id) ? 'V' : 'Ω'
  const basis = s.shape === 'drop' || (s.shape === 'inductor' && s.id !== 'lf') ? ' · 基准频率' : ''
  return (
    s.label +
    '　' +
    s.info +
    (typeof value === 'number' ? ' · ' + value.toFixed(props.digits) + ' ' + unit + basis : '')
  )
})
const pick = (id: string) => emit('select', { kind: 'element', id })
</script>

<template>
  <div class="circuit">
    <div class="heading">
      <strong>{{ title }}</strong>
      <button v-if="im" @click="state.split = !split">{{ split ? '合并转子电阻' : '分解功率' }}</button>
      <span v-else-if="tx">{{ params.secondary === 'open' ? '二次开路' : '二次带载' }}</span>
      <span v-else>{{ dc ? '直流稳态' : '每相有效值' }}</span>
    </div>
    <div class="art">
      <svg viewBox="0 0 440 336" aria-label="等效电路，选择符号查看物理关联">
        <g class="conductor">
          <template v-if="network">
            <path :d="im ? 'M34 85 H347 V270 H34' : 'M34 85 H400 M34 270 H400'" />
            <path d="M200 85 V122 H144 V270 M200 122 H230 V270" />
            <template v-if="tx && params.secondary === 'loaded'">
              <path d="M400 85 V270" />
              <rect x="389" y="142" width="22" height="62" fill="white" />
            </template>
            <g fill="currentColor">
              <circle
                v-for="p in [
                  [200, 85],
                  [200, 122],
                  [144, 270],
                  [230, 270],
                ]"
                :key="p.join()"
                :cx="p[0]"
                :cy="p[1]"
                r="3.4"
              />
              <path d="M46 81 L56 85 L46 89 Z M212 81 L222 85 L212 89 Z M196 101 L200 111 L204 101 Z" />
            </g>
          </template>
          <template v-else>
            <path d="M53 64 H377 V154 H53 M53 238 H377 V304 H53" />
            <path
              v-if="shunt"
              d="M53 64 H10 V238 H53 M53 154 H23 V221 M23 221 V232 Q12 238 23 244 V304 H53"
            />
            <path d="M77 60 L87 64 L77 68 Z M77 234 L87 238 L77 242 Z" fill="currentColor" />
          </template>
          <circle v-for="p in terminals" :key="p.id" :cx="p.x" :cy="p.y" r="5" fill="white" />
        </g>
        <g class="annotation">
          <text
            v-for="p in terminals"
            :key="p.id"
            :x="p.x"
            :y="p.y + ([64, 85, 238].includes(p.y) ? -14 : 23)"
          >
            {{ p.id }}
          </text>
          <template v-if="network">
            <text x="45" y="173">U₁</text>
            <text x="48" y="46">I₁</text>
            <text x="222" y="46">I₂′</text>
            <text x="178" y="109">I₀</text>
            <text x="182" y="242">{{ tx ? 'Vm' : 'Vg' }}</text>
            <text v-if="tx" x="351" y="180">{{ params.secondary === 'open' ? 'U₂′' : 'ZL′' }}</text>
            <text x="214" y="316">
              {{ im ? '转子量均折算至定子侧' : hv ? '一次 H　·　二次 X′' : '一次 X　·　二次 H′' }}
            </text>
          </template>
          <template v-else>
            <text x="55" y="114">{{ dc ? 'Uₐ' : 'U' }}</text>
            <text x="80" y="36">{{ dc ? 'Iₐ' : 'I' }}</text>
            <text x="55" y="276">Uf</text>
            <text x="84" y="211">If</text>
            <text x="218" y="188" class="note">
              {{ shunt ? '共用直流端电压' : dc ? '独立励磁电源' : '独立转子励磁' }}
            </text>
          </template>
        </g>
        <g
          v-for="s in symbols"
          :key="s.id"
          :transform="'translate(' + s.x + ' ' + s.y + ')'"
          class="symbol"
          role="button"
          tabindex="0"
          :aria-label="s.label + ' · ' + s.info"
          :class="{ linked: linked.elements.includes(s.id), chosen: chosen?.id === s.id }"
          @click="pick(s.id)"
          @keydown.enter="pick(s.id)"
          @keydown.space.prevent="pick(s.id)"
        >
          <title>{{ s.info }}</title>
          <rect
            class="hit"
            :x="s.vertical ? -21 : -30"
            :y="s.vertical ? -32 : -43"
            :width="s.vertical ? 42 : 60"
            :height="s.vertical ? 64 : 64"
            rx="8"
          />
          <g class="conductor" :transform="s.vertical ? 'rotate(90)' : undefined">
            <rect x="-24" y="-18" width="48" height="36" class="erase" />
            <path v-if="s.shape === 'inductor'" d="M-24 0 q6 -24 12 0 q6 -24 12 0 q6 -24 12 0 q6 -24 12 0" />
            <rect v-else-if="s.shape === 'resistor'" x="-24" y="-9" width="48" height="18" />
            <path
              v-else-if="s.shape === 'drop'"
              d="M-24 0 L0 -17 L24 0 L0 17 Z M-16 0 h8 M-12 -4 v8 M8 0 h8"
            />
            <path v-else-if="s.shape === 'brush'" d="M-24 0 h17 M-7 -12 v24 M7 -12 v24 M7 0 h17" />
            <path v-else-if="s.shape === 'open'" d="M-24 0 H-14 L11 -14 M14 0 H24" />
            <g v-else>
              <circle r="20" />
              <path d="M-24 0 H-20 M20 0 H24 M-10 -4 v8 M-14 0 h8 M10 -4 v8" />
            </g>
          </g>
          <text :x="s.vertical ? (s.id === 'emf' ? -44 : 42) : 0" :y="s.vertical ? 6 : -23">
            {{ s.label }}
          </text>
        </g>
      </svg>
    </div>
    <div class="equation">{{ formula }}</div>
    <p>{{ details }}</p>
  </div>
</template>

<style scoped>
.circuit {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  min-width: 0;
}
.heading {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}
.heading strong {
  font-size: 16px;
}
.heading span,
.heading button {
  font-size: 13px;
  color: var(--muted);
}
.art {
  flex: 1;
  display: grid;
  align-items: center;
  min-height: 196px;
}
svg {
  width: 100%;
  max-height: 450px;
  color: #173e74;
}
.conductor {
  stroke: currentColor;
  fill: none;
  stroke-width: 2.6;
  stroke-linejoin: round;
}
text {
  font:
    600 18px 'Segoe UI',
    'Microsoft YaHei',
    sans-serif;
  text-anchor: middle;
  fill: currentColor;
}
.note,
.annotation text:last-child {
  font-size: 16px;
  fill: #536b89;
}
.symbol {
  cursor: pointer;
  outline: 0;
}
.symbol .hit {
  fill: transparent;
  stroke: none;
}
.symbol .erase {
  stroke: none;
  fill: white;
}
.symbol:is(:hover, :focus-visible, .linked, .chosen) {
  color: #b25408;
}
.symbol:is(:hover, :focus-visible, .linked, .chosen) :is(.hit, .erase) {
  fill: #fff1cf;
}
.symbol:is(:focus-visible, .chosen) .hit {
  stroke: #c1630c;
  stroke-width: 1.5;
}
.equation {
  padding: 11px 6px;
  border-radius: 7px;
  text-align: center;
  font-size: 16px;
  background: var(--soft);
  color: #154d9e;
}
p {
  margin: 0;
  color: var(--muted);
  line-height: 1.65;
  min-height: 45px;
  font-size: 13px;
}
</style>
