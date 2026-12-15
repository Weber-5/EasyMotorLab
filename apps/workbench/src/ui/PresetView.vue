<script setup lang="ts">
import { computed, ref } from 'vue'
import { CircleCheck, CopyPlus, TriangleAlert } from '@lucide/vue'
import type { Machine } from '../domain/types'
import type { Desk } from '../domain/workspace'
import { dirty } from '../domain/case'
import { ratingDefinitions } from '../domain/ratings'
import { presetDefaults, snapshotPreset } from '../domain/presets'
import Dialog from './Dialog.vue'

const props = defineProps<{ desk: Desk; library: Machine[]; error: string }>()
const emit = defineEmits<{ create: [Machine]; close: [] }>()
const source = props.desk.machine
const input = props.desk.c.draft
const form = ref(presetDefaults(source, input))
const meta = ratingDefinitions(source.family)
const auto = new Set(['load', 'fieldVoltage', 'lvVoltage', 'lvCurrent'])
if (source.family === 'tx') auto.add('current')
if (source.family === 'sm') auto.add('speed')
if (source.family === 'dc' && input.params.excitation === 'shunt') auto.add('field')
const preview = computed(() => {
  try {
    return { machine: snapshotPreset(source, input, form.value, props.library) }
  } catch (e) {
    return { error: e instanceof Error ? e.message : '当前参数不适用于本模板，请核对几何与接线。' }
  }
})
const round = (n?: number) => (n === undefined ? '—' : Number(n.toPrecision(8)))
</script>
<template>
  <Dialog
    wide
    title="另存为教学预设"
    :subtitle="
      source.name +
      ' · ' +
      (dirty(desk.c) ? '使用当前草稿' : '使用已提交的工况 r' + desk.c.revision) +
      ' · 原设备的参数和记录会保留'
    "
    @close="emit('close')"
  >
    <div class="identity">
      <label>预设名称<input autofocus v-model="form.name" maxlength="48" aria-label="预设名称" /></label>
      <label
        >预设标识<input v-model.trim="form.id" maxlength="96" aria-label="预设标识" spellcheck="false"
      /></label>
      <label
        >修订<input v-model.trim="form.revision" maxlength="96" aria-label="预设修订" spellcheck="false"
      /></label>
    </div>
    <div v-if="preview.machine" class="pass" role="status">
      <CircleCheck :size="17" />{{ preview.machine.variant }} · {{ preview.machine.parts.length }} 个部件 ·
      {{ preview.machine.windings.length }} 组绕组
    </div>
    <div v-else class="bad" role="alert"><TriangleAlert :size="16" />{{ preview.error }}</div>
    <section>
      <h3>合成铭牌与量程依据</h3>
      <p>额定量用来设置虚拟仪表和调节范围。当前实验的读数不会写到铭牌上。</p>
      <div class="ratings">
        <label v-for="key of Object.keys(form.ratings)" :key="key">
          {{ meta[key].label }} · {{ meta[key].unit }}
          <span v-if="auto.has(key)" class="derived"
            >{{ round(preview.machine?.ratings[key]) }} <small>换算</small></span
          >
          <input
            v-else
            type="number"
            min="0"
            step="any"
            v-model.number="form.ratings[key]"
            :aria-label="'预设' + meta[key].label"
          />
        </label>
      </div>
      <p v-if="source.family === 'tx'">低压侧额定电压按匝比折算，两侧额定电流按单相容量换算。</p>
      <p v-else>
        额定轴转矩按轴功率和转速换算。{{ source.family === 'sm' ? '同步转速由额定频率与极数决定。' : ''
        }}{{ source.family === 'im' ? '换极时先按原额定转差率估算。额定转速须低于同步转速。' : '' }}
      </p>
    </section>
    <p class="scope">
      新预设使用当前参数、匝数和端序，按接法重新生成指导接线。实验记录、备注和原始场数据留在原项目。改动几何与匝数后，请单独核对等效参数。
    </p>
    <p v-if="error" class="bad" role="alert">{{ error }}</p>
    <template #actions>
      <small>保存在本机设备库。可以从设备资料导出自建预设。</small>
      <button @click="emit('close')">取消</button>
      <button
        class="primary"
        :disabled="!preview.machine"
        @click="preview.machine && emit('create', preview.machine)"
      >
        <CopyPlus :size="16" />创建并打开
      </button>
    </template>
  </Dialog>
</template>
<style scoped>
.identity,
.ratings {
  display: grid;
  gap: 14px;
}
.identity {
  grid-template-columns: 1.6fr 1.25fr 0.7fr;
}
.ratings {
  grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
  margin: 15px 0;
}
label {
  display: grid;
  gap: 6px;
  color: var(--muted);
  font-size: 13px;
  min-width: 0;
}
input,
.derived {
  font-size: 14px;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}
.derived {
  padding: 6px 9px;
  display: flex;
  gap: 6px;
  align-items: center;
  justify-content: space-between;
  background: #f1f5fa;
  border-radius: 7px;
}
.derived small {
  margin-left: auto;
}
section {
  border-block: 1px solid var(--line);
  padding: 16px 0;
}
p,
small {
  font-size: 13px;
  color: var(--muted);
  line-height: 1.7;
}
h3 {
  margin-bottom: 5px;
}
.pass,
.bad {
  padding: 9px 10px;
  background: #e9f7f1;
  color: var(--good);
  border-radius: 7px;
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 14px 0;
  font-size: 13px;
}
.bad {
  background: #fff0ee;
  color: var(--danger);
}
.scope {
  margin-top: 14px;
}
small {
  margin-right: auto;
}
</style>
