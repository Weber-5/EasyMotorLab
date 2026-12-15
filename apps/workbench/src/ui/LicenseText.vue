<script setup lang="ts">
import { ref, onMounted } from 'vue'
import location from '../../../../assets/legal/THIRD_PARTY_NOTICES.txt?url'
const notices = ref('正在载入本地许可说明…')
onMounted(async () => {
  try {
    const res = await fetch(location)
    if (!res.ok) throw new Error()
    notices.value = await res.text()
  } catch {
    notices.value = '未能读取第三方声明。请核对安装包完整性。'
  }
})
</script>
<template>
  <pre tabindex="0">{{ notices }}</pre>
</template>
<style scoped>
pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font:
    13px/1.55 Consolas,
    monospace;
}
</style>
