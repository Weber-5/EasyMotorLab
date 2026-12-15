<script setup lang="ts">
import { computed } from 'vue'
import { ArrowUpRight, Link2 } from '@lucide/vue'
import type { Linked, Machine, ViewId } from '../domain/types'
const props = defineProps<{ linked: Linked; view: ViewId; machine: Machine }>()
const emit = defineEmits<{ navigate: [view: ViewId] }>()
const to = computed(
  () =>
    [
      { view: 'assembly', text: '定位部件', count: props.linked.parts.length },
      { view: 'field', text: '查看场区', count: props.linked.regions.length },
      { view: 'electrical', text: '电气解释', count: props.linked.elements.length },
    ] as const,
)
</script>
<template>
  <div v-if="linked.notes.length && view !== 'assembly'" class="related">
    <h3><Link2 :size="16" /> 关联说明</h3>
    <p v-for="note in linked.notes" :key="note">{{ note }}</p>
    <div class="links">
      <template v-for="t in to" :key="t.view"
        ><button v-if="t.view !== view && t.count" @click="emit('navigate', t.view)">
          {{ t.text }}<ArrowUpRight :size="14" /></button
      ></template>
    </div>
  </div>
</template>
<style scoped>
.related {
  padding: 12px 14px;
  border-block: 1px solid var(--line);
  font-size: 13px;
  background: #f8fbff;
}
h3,
.links {
  display: flex;
  gap: 6px;
  align-items: center;
  flex-wrap: wrap;
}
h3 {
  font-size: 14px;
}
p {
  margin: 5px 0;
  color: var(--muted);
}
.links {
  margin-top: 9px;
}
button {
  font-size: 12px;
  padding: 4px 7px;
  min-height: 29px;
  color: var(--blue);
}
</style>
