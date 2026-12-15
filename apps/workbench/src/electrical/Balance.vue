<script setup lang="ts">
import { computed } from 'vue'
import { ArrowDown, ArrowUp } from '@lucide/vue'
import type { Quantity, Selection } from '../domain/types'

const props = defineProps<{
  values: Record<string, number>
  quantities: Record<string, Quantity>
  digits: number
}>()
const emit = defineEmits<{ select: [Selection] }>()
const stages = computed(() => {
  const x = props.values
  const lines = [
    ['totalInput', 'fieldCopper'],
    ['power', 'armatureCopper', 'brushLoss', 'statorCopper', 'primaryCopper', 'ironLoss', 'secondaryCopper'],
    ['gapPower', 'rotorCopper'],
    ['convertedPower', 'rotLoss'],
    ['shaftPower'],
    ['outputPower'],
  ]
  return lines.map((line) => line.filter((k) => k in x)).filter((line) => line.length)
})
const pick = (id: string) => emit('select', { kind: 'quantity', id })
const drops = ['emf', 'resistiveDrop', 'brushDrop']
const frac = (key: string) =>
  (100 * Math.abs(props.values[key])) / Math.max(1e-12, Math.abs(props.values[stages.value[0][0]])) + '%'
</script>

<template>
  <section class="balance">
    <template v-if="values.brushDrop !== undefined">
      <h3>
        电枢电压平衡 <small>{{ values.voltage.toFixed(digits) }} V</small>
      </h3>
      <div class="bar">
        <div
          v-for="key in drops"
          :key="key"
          :style="{ width: (100 * values[key]) / values.voltage + '%' }"
        ></div>
      </div>
      <div class="voltages">
        <button class="quiet" v-for="key in drops" :key="key" @click="pick(key)">
          <i></i>{{ quantities[key].label }} {{ values[key].toFixed(digits) }} V
        </button>
      </div>
    </template>
    <h3>功率流 <small>W</small></h3>
    <div class="row" v-for="([name, ...loss], index) in stages" :key="name">
      <div>
        <component :is="values[name] >= 0 ? ArrowDown : ArrowUp" v-if="index" class="flow" :size="16" />
        <button @click="pick(name)" class="power">
          <span>{{ quantities[name].label }}</span><strong>{{ values[name].toFixed(digits) }}</strong>
          <i :style="{ width: frac(name) }"></i>
        </button>
      </div>
      <div class="loss">
        <button class="quiet" v-for="key in loss" :key="key" @click="pick(key)">
          <span>{{ quantities[key].label }}</span><b>− {{ values[key].toFixed(digits) }}</b>
        </button>
      </div>
    </div>
    <div class="summary">
      <span v-if="values.efficiency !== undefined"
        >总效率 {{ (values.efficiency * 100).toFixed(digits) }} %</span
      >
      <span>平衡残差 {{ values.balanceError.toExponential(2) }} W</span>
    </div>
  </section>
</template>

<style scoped>
.balance {
  display: flex;
  flex-direction: column;
  padding: 15px;
  gap: 5px;
  min-width: 0;
}
h3 {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 5px;
}
small {
  font-weight: 400;
  color: var(--muted);
}
.bar {
  height: 15px;
  display: flex;
  border-radius: 5px;
  overflow: hidden;
}
.bar div:first-child,
.voltages button:first-child i {
  background: var(--blue);
}
.bar div:nth-child(2),
.voltages button:nth-child(2) i {
  background: var(--accent);
}
.bar div:nth-child(3),
.voltages button:nth-child(3) i {
  background: var(--good);
}
.voltages,
.summary {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  font-size: 13px;
  justify-content: space-between;
}
.voltages {
  border-bottom: 1px solid var(--line);
  padding-bottom: 7px;
  margin-bottom: 6px;
}
.voltages button,
.loss button {
  padding: 1px;
  min-height: 24px;
}
.voltages i {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  align-items: end;
  flex: 1;
}
.power {
  position: relative;
  display: flex;
  align-items: baseline;
  width: 100%;
  justify-content: space-between;
  flex-wrap: wrap;
  padding: 6px 8px 9px;
  overflow: hidden;
  background: var(--soft);
  border: 1px solid #c1d6fc;
  font-size: 13px;
}
.power i {
  position: absolute;
  left: 0;
  bottom: 0;
  height: 4px;
  background: var(--blue);
}
.flow {
  display: block;
  margin: 0 auto 3px;
  color: var(--blue);
}
.loss button {
  width: 100%;
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  font-size: 13px;
  color: var(--accent);
}
.loss b {
  font-weight: 500;
}
.summary {
  color: var(--good);
  margin-top: 10px;
}
</style>
