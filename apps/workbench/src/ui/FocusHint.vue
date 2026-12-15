<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'

const hint = ref('')
const anchor = shallowRef<Element>()
const left = ref(0),
  top = ref(0),
  above = ref(false)
let scheduled = 0
function clear() {
  cancelAnimationFrame(scheduled)
  scheduled = 0
  hint.value = ''
  anchor.value = undefined
}
function show() {
  clear()
  scheduled = requestAnimationFrame(() => {
    scheduled = 0
    const el = document.activeElement
    if (!el || !el.matches(':focus-visible') || !el.closest('.eml-app')) return
    const text =
      el.getAttribute('title') ||
      el.getAttribute('aria-description') ||
      el.querySelector(':scope > title')?.textContent ||
      el.closest('label')?.getAttribute('title')
    if (!text?.trim() || text.trim() === el.textContent?.trim()) return
    const rect = el.getBoundingClientRect()
    const root = el.closest('dialog[open]') ?? document.body
    const box = root === document.body ? { top: 0, left: 0 } : root.getBoundingClientRect()
    const x = (rect.left + rect.right) / 2
    const margin = Math.min(190, innerWidth / 2)
    left.value = Math.max(margin, Math.min(innerWidth - margin, x)) - box.left
    above.value = rect.bottom > innerHeight * 0.6
    top.value = (above.value ? rect.top - 8 : rect.bottom + 8) - box.top
    anchor.value = root
    hint.value = text.trim()
  })
}
function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape') clear()
}
function onScroll() {
  // Keyboard focus scrolls the control into view before the next paint.
  // Keep the pending measurement, dismiss a hint whose target moved later.
  if (!scheduled) clear()
}
onMounted(() => {
  window.addEventListener('focusin', show)
  window.addEventListener('focusout', clear)
  window.addEventListener('pointerdown', clear)
  window.addEventListener('keydown', onKey)
  window.addEventListener('resize', clear)
  document.addEventListener('scroll', onScroll, true)
})
onBeforeUnmount(() => {
  window.removeEventListener('focusin', show)
  window.removeEventListener('focusout', clear)
  window.removeEventListener('pointerdown', clear)
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('resize', clear)
  document.removeEventListener('scroll', onScroll, true)
  clear()
})
</script>
<template>
  <Teleport v-if="anchor && hint" :to="anchor">
    <aside
      role="tooltip"
      class="focus-hint"
      :class="{ above }"
      :style="{ left: left + 'px', top: top + 'px' }"
    >
      {{ hint }}
    </aside>
  </Teleport>
</template>
<style scoped>
.focus-hint {
  position: absolute;
  z-index: 40;
  transform: translateX(-50%);
  max-width: min(360px, 92vw);
  width: max-content;
  padding: 7px 10px;
  border-radius: 7px;
  box-shadow: 0 4px 15px #142d5430;
  background: #123052;
  color: white;
  font-size: 13px;
  line-height: 1.55;
  overflow-wrap: anywhere;
  pointer-events: none;
}
.focus-hint.above {
  transform: translate(-50%, -100%);
}
</style>
