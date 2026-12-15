<script setup lang="ts">
import { ref } from 'vue'
import type { Diagnostic, SteadyResult } from '../domain/types'
import { quantities } from '../electrical/quantities'
import { instantiateSteady } from '../runtime/steady'

defineProps<{ digits: number }>()
const measurements = [
  { key: 'voltage', label: '校核电压 / V' },
  { key: 'current', label: '校核电流 / A' },
  { key: 'power', label: '校核有功 / W' },
] as const
const input = ref({ voltage: 100, current: 0.5, power: 30 })
const meta = quantities('transformer')
const result = ref<SteadyResult>()
const message = ref('')
const busy = ref(false)
let kernel: Awaited<ReturnType<typeof instantiateSteady>> | undefined

function clear() {
  message.value = ''
  result.value = undefined
}
async function estimate() {
  if (busy.value) return
  clear()
  busy.value = true
  try {
    if (!kernel) {
      const response = await fetch(new URL('../generated/em_web.wasm', import.meta.url))
      if (!response.ok) throw new Error()
      kernel = await instantiateSteady(await response.arrayBuffer())
    }
    result.value = kernel('tx', 'transformer', {
      params: { secondary: 'estimate', ...input.value },
      windings: [],
      wires: [],
    })
  } catch (error) {
    const problem = error as Diagnostic
    const field = measurements.find((m) => m.key === problem.field)
    message.value = field ? field.label + ' · ' + problem.message : '无法读取离线校核模块，请检查安装文件。'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <section class="check" aria-label="变压器独立校核">
    <strong>独立校核 · 单相稳态</strong>
    <p>
      可改写示例读数。近似忽略一次铜损及串联压降，按 I<sub>fe</sub> = P / U、Iₘ = √(I² − I<sub>fe</sub>²)
      反算。校核结果不写入实验记录。
    </p>
    <form @submit.prevent="estimate">
      <label v-for="item in measurements" :key="item.key">
        {{ item.label }}
        <input
          type="number"
          required
          step="any"
          v-model.number="input[item.key]"
          :disabled="busy"
          @input="clear"
        />
      </label>
      <button :disabled="busy">{{ busy ? '计算中' : '反算励磁参数' }}</button>
    </form>
    <div role="status">
      <p v-if="message" class="error">{{ message }}</p>
      <template v-if="result">
        <p v-for="(v, key) in result.values" :key="key">
          {{ meta[key].label }} <strong>{{ v.toFixed(digits) }} {{ meta[key].unit }}</strong>
        </p>
        <p v-for="note of result.notes" :key="note">{{ note }}</p>
      </template>
    </div>
  </section>
</template>

<style scoped>
.check {
  background: var(--soft);
  padding: 14px;
  margin-top: 14px;
  border-radius: 9px;
}
p {
  margin: 6px 0;
  font-size: 13px;
}
form {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 10px;
}
label {
  display: grid;
  gap: 5px;
}
input {
  width: 118px;
}
.error {
  color: var(--danger);
}
</style>
