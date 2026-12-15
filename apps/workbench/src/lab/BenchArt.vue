<script setup lang="ts">
import { computed } from 'vue'
import type { Machine, Input, Quantity, Selection } from '../domain/types'
const props = defineProps<{
  machine: Machine
  input: Input
  meta: Record<string, Quantity>
  values: Record<string, number>
  digits: number
  ranges: Record<string, number>
  validWiring: boolean
}>()
const emit = defineEmits<{ select: [Selection] }>()
const tx = computed(() => props.machine.family === 'tx')
const groups = computed(() => {
  const current = props.machine.family === 'dc' || tx.value ? 'current' : 'lineCurrent'
  return [
    {
      title: props.machine.family === 'sm' || props.machine.family === 'dc' ? '直流励磁源' : '虚拟电源',
      ids:
        props.machine.family === 'sm' || props.machine.family === 'dc'
          ? ['field', 'fieldVoltage']
          : ['voltage', 'frequency'],
    },
    { title: '功率分析仪', ids: [current, 'power'] },
    tx.value
      ? { title: '励磁参数 · 折算', ids: ['estimatedRfe', 'estimatedXm'] }
      : { title: '转速转矩仪', ids: ['speed', 'load'] },
  ]
})
function read(key: string) {
  const value = props.values[key]
  if (!Number.isFinite(value)) return '—'
  const n = value.toFixed(Math.min(props.digits, Math.abs(value) >= 100 ? 1 : 3))
  return n + ' ' + props.meta[key].unit
}
const pick = (id: string) => emit('select', { kind: 'quantity', id })
const primary = computed(() =>
  tx.value
    ? props.input.params.supply === 'lv'
      ? '低压侧 X1 / X2'
      : '高压侧 H1 / H2'
    : props.machine.family === 'dc'
      ? props.input.params.excitation === 'shunt'
        ? '并励直流机'
        : '他励直流机'
      : props.machine.family === 'im'
        ? '笼型异步机'
        : props.machine.kind === 'round'
          ? '隐极同步机'
          : '凸极同步机',
)
</script>

<template>
  <svg viewBox="0 0 920 236" role="group" aria-label="试验台示意与仪器读数" class="bench">
    <defs>
      <linearGradient id="em-blue" x2="0" y2="1">
        <stop stop-color="#4183c4" />
        <stop offset=".17" stop-color="#659bd5" />
        <stop offset=".46" stop-color="#2c6ba7" />
        <stop offset=".85" stop-color="#104576" />
        <stop offset="1" stop-color="#09294f" />
      </linearGradient>
      <linearGradient id="em-steel" x2="0" y2="1">
        <stop stop-color="#8595ac" />
        <stop offset=".2" stop-color="#f9fbff" />
        <stop offset=".4" stop-color="#d8e1ea" />
        <stop offset=".84" stop-color="#74859c" />
        <stop offset="1" stop-color="#455d79" />
      </linearGradient>
      <linearGradient id="em-cu">
        <stop stop-color="#9e471d" />
        <stop offset=".27" stop-color="#ffb263" />
        <stop offset=".6" stop-color="#e17b35" />
        <stop offset="1" stop-color="#923e17" />
      </linearGradient>
      <pattern id="em-grid" width="34" height="34" patternUnits="userSpaceOnUse">
        <path d="M34 0H0V34" fill="none" stroke="#bdd3eb" stroke-width=".7" />
      </pattern>
      <filter id="em-blur" x="-20%" y="-50%" width="140%" height="200%">
        <feGaussianBlur stdDeviation="4" />
      </filter>
    </defs>
    <rect width="920" height="236" fill="url(#em-grid)" />
    <ellipse cx="461" cy="213" rx="408" ry="9" fill="#3d6382" opacity=".28" filter="url(#em-blur)" />
    <!-- Rear instrument rack and feet -->
    <g stroke="#7087a5" fill="url(#em-steel)">
      <rect x="341" y="82" width="12" height="104" />
      <rect x="839" y="82" width="12" height="104" />
      <rect x="312" y="77" width="568" height="10" rx="3" />
      <path d="M68 190H837L878 203H40Z" fill="#edf4fb" />
      <rect x="40" y="203" width="838" height="10" rx="2" />
      <path d="M62 213h49v6H62zm750 0h49v6h-49z" fill="#405875" />
    </g>
    <g v-if="validWiring" fill="none" stroke-width="3">
      <path d="M350 69C335 120 247 29 207 74" stroke="#ae3b35" />
      <path d="M362 69C338 142 276 28 224 74" stroke="#273b50" />
      <path d="M527 69C518 121 299 68 284 113" stroke="#2466ad" />
      <path d="M539 69C530 132 311 70 298 121" stroke="#be5644" />
      <path :d="tx ? 'M709 69C699 120 535 88 504 122' : 'M709 69C702 150 460 50 460 133'" stroke="#466288" />
    </g>

    <g v-for="(group, i) of groups" :key="group.title" :transform="'translate(' + (322 + 182 * i) + ' 7)'">
      <rect x="4" y="3" width="171" height="67" rx="6" fill="#7188a4" />
      <rect width="171" height="68" rx="6" stroke="#92a4bb" fill="#f6f9fe" />
      <text x="10" y="14" class="meter-name">{{ group.title }}</text>
      <rect x="8" y="19" width="132" height="41" rx="3" fill="#0d233b" />
      <g
        v-for="(key, j) of group.ids"
        :key="key"
        tabindex="0"
        role="button"
        class="meter"
        :aria-label="meta[key].label + ' ' + read(key) + ' ' + meta[key].direction"
        @click="pick(key)"
        @keydown.enter="pick(key)"
        @keydown.space.prevent="pick(key)"
      >
        <title>{{ meta[key].label }} · {{ read(key) }} · {{ meta[key].direction }}</title>
        <rect x="8" :y="19 + j * 20" width="132" height="20" fill="transparent" />
        <text x="14" :y="34 + j * 19" :fill="Math.abs(values[key]) > ranges[key] ? '#ff927e' : '#8df4fa'">
          {{ read(key) }}
        </text>
      </g>
      <circle cx="155" cy="33" r="10" fill="url(#em-steel)" stroke="#91a3b6" />
      <path d="M155 33l-3 -7" stroke="#355371" stroke-width="2" />
      <circle cx="150" cy="53" r="3.4" fill="#b43431" />
      <circle cx="161" cy="53" r="3.4" fill="#254264" />
    </g>

    <g v-if="!tx" stroke="#264e7a">
      <!-- Collinear mechanical path: motor, coupling, torque sensor and dynamometer. -->
      <rect x="297" y="139" width="326" height="16" rx="5" fill="url(#em-steel)" />
      <g fill="url(#em-blue)">
        <path d="M116 158h156l24 39H89Z" />
        <rect x="70" y="192" width="247" height="8" rx="2" />
        <ellipse cx="91" cy="144" rx="28" ry="48" />
        <rect x="89" y="89" width="202" height="107" rx="27" />
        <ellipse cx="286" cy="143" rx="31" ry="52" />
        <ellipse cx="291" cy="144" rx="23" ry="41" fill="#195289" />
        <ellipse cx="302" cy="147" rx="16" ry="27" />
        <ellipse cx="312" cy="147" rx="9" ry="16" fill="url(#em-steel)" />
        <g v-if="machine.family !== 'dc'">
          <path
            v-for="i in 12"
            :key="i"
            :d="'M103 ' + (97 + 7 * i) + ' h155'"
            stroke="#082c51"
            stroke-width="3"
          />
          <path
            v-for="i in 12"
            :key="i"
            :d="'M103 ' + (95 + 7 * i) + ' h155'"
            stroke="#669ace"
            stroke-width="1.5"
          />
        </g>
        <g v-else>
          <rect x="113" y="91" width="38" height="103" rx="5" fill="#203c5d" />
          <rect
            v-for="i in 7"
            :key="i"
            x="118"
            :y="95 + i * 11"
            width="28"
            height="6"
            rx="2"
            fill="#c98c50"
          />
          <rect x="234" y="91" width="11" height="103" rx="5" />
        </g>
        <rect x="155" y="61" width="81" height="36" rx="4" />
        <path d="M152 61l7 -6h76l6 6z" fill="#5a96cd" />
        <circle
          v-for="i in machine.family === 'dc' ? 2 : 3"
          :key="i"
          :cx="158 + i * 18"
          cy="78"
          r="5"
          fill="#f9b35c"
        />
      </g>
      <g fill="url(#em-steel)">
        <path d="M425 162h68v33h-68z" />
        <rect x="416" y="124" width="86" height="46" rx="7" />
        <rect x="434" y="128" width="51" height="38" rx="4" fill="#4c657d" />
        <text x="459" y="151" class="sensor">T · n</text>
        <rect x="408" y="192" width="106" height="8" rx="2" />
        <path d="M601 160h161l13 36H587Z" />
        <rect x="575" y="192" width="221" height="8" rx="2" />
        <rect x="591" y="105" width="177" height="83" rx="23" />
        <ellipse cx="595" cy="147" rx="28" ry="40" />
        <ellipse cx="579" cy="147" rx="15" ry="24" />
        <ellipse cx="567" cy="147" rx="7" ry="14" />
        <rect x="739" y="108" width="42" height="76" rx="13" />
        <path v-for="i in 9" :key="i" :d="'M749 ' + (115 + i * 6) + ' h20'" stroke-width="2.7" />
      </g>
      <g stroke="#a65012">
        <rect x="340" y="119" width="51" height="76" rx="7" fill="#f59932" />
        <rect x="334" y="192" width="63" height="7" fill="#fcaf4d" />
        <g v-for="j in 5" :key="j">
          <circle v-for="i in 7" :key="i" :cx="339 + j * 9" :cy="119 + i * 9" r="2.1" fill="#8d4716" />
        </g>
      </g>
      <rect x="628" y="131" width="95" height="31" rx="3" fill="#ecf4fd" stroke="#99aec6" />
      <text x="675" y="151" class="label">测功机</text>
    </g>
    <g v-else>
      <rect x="71" y="59" width="231" height="139" rx="5" fill="url(#em-steel)" stroke="#435f80" />
      <path d="M100 82h69v92h-69zM203 82h69v92h-69z" fill="#334962" />
      <rect x="135" y="78" width="103" height="101" rx="10" fill="#f0bd76" />
      <rect
        v-for="i in 15"
        :key="i"
        x="135"
        :y="73 + i * 6.5"
        width="103"
        height="6"
        rx="3"
        fill="url(#em-cu)"
        stroke="#995023"
      />
      <circle v-for="i in 4" :key="i" :cx="80 + 43 * i" cy="66" r="6" stroke="#86462a" fill="#edb66a" />
      <rect x="357" y="110" width="465" height="77" rx="9" fill="#f7fbff" stroke="#b3c9df" />
      <g v-for="(prefix, i) of ['H', 'X']" :key="prefix" :transform="'translate(' + (378 + i * 228) + ' 0)'">
        <text class="label" x="90" y="130">
          {{ i === 0 ? '高压' : '低压' }} ·
          {{
            (input.params.supply === 'hv') === (i === 0)
              ? '一次供电'
              : input.params.secondary === 'open'
                ? '二次开路'
                : '二次带载'
          }}
        </text>
        <g v-for="j in 2" :key="j">
          <circle :cx="84 * j - 64" cy="157" r="12" :fill="j === 1 ? '#b93831' : '#334962'" />
          <circle :cx="84 * j - 64" cy="157" r="6" fill="#eeab53" />
          <text :x="84 * j - 32" y="162" class="label">{{ prefix + j }}</text>
        </g>
      </g>
    </g>
    <rect x="81" y="13" width="210" height="31" rx="15" fill="#fff" stroke="#b2cce7" />
    <text class="label" x="186" y="34">{{ primary }}</text>
  </svg>
</template>

<style scoped>
.bench {
  width: 100%;
  height: 100%;
  display: block;
}
.label,
.sensor {
  font-size: 14px;
  font-weight: 600;
  fill: #234265;
  stroke: none;
  text-anchor: middle;
}
.sensor {
  fill: white;
}
.meter-name {
  font-size: 12px;
  fill: #243c58;
  font-weight: 600;
}
.meter {
  cursor: pointer;
  font:
    bold 15px Consolas,
    monospace;
  letter-spacing: 0.4px;
}
.meter:focus,
.meter:hover {
  outline: 2px solid var(--blue);
}
</style>
