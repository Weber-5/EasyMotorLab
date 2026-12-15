<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, useId } from 'vue'
import { X } from '@lucide/vue'
defineProps<{ title: string; wide?: boolean; subtitle?: string }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
const titleId = useId()
onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => dialog.value?.close())
</script>
<template>
  <dialog
    ref="dialog"
    :class="{ 'wide-dialog': wide }"
    :aria-labelledby="titleId"
    @cancel.prevent="emit('close')"
  >
    <header>
      <div>
        <h2 :id="titleId">{{ title }}</h2>
        <p v-if="subtitle">{{ subtitle }}</p>
      </div>
      <button class="icon quiet" aria-label="关闭窗口" @click="emit('close')"><X :size="19" /></button>
    </header>
    <div class="dialog-body"><slot /></div>
    <footer v-if="$slots.actions"><slot name="actions" /></footer>
  </dialog>
</template>
<style scoped>
dialog {
  width: min(600px, 92vw);
  max-width: none;
  max-height: 90vh;
  border: none;
  border-radius: 16px;
  color: var(--ink);
  padding: 0;
  box-shadow:
    0 24px 94px #081d483d,
    0 4px 15px #0c235522;
}
dialog[open] {
  display: flex;
  flex-direction: column;
}
.wide-dialog {
  width: min(1000px, 94vw);
}
dialog::backdrop {
  background: #132c4d66;
  backdrop-filter: blur(2px);
}
header,
footer {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: none;
  padding: 16px 22px;
}
header {
  justify-content: space-between;
  border-bottom: 1px solid var(--line);
}
h2 {
  font-size: 18px;
}
header p {
  font-size: 13px;
  color: var(--muted);
  padding-top: 4px;
}
.dialog-body {
  padding: 18px 22px;
  overflow: auto;
  min-height: 0;
  overscroll-behavior: contain;
}
footer {
  border-top: 1px solid var(--line);
  background: #f8fafd;
  justify-content: flex-end;
  flex-wrap: wrap;
}
</style>
