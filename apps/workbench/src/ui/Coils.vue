<script setup lang="ts">
import { computed } from 'vue'
import { ArrowLeftRight, ChevronRight, RotateCcw } from '@lucide/vue'
import { editWinding } from '../domain/case'
import { shown, type Desk } from '../domain/workspace'
import { labLocked } from '../lab'
import type { Diagnostic, Machine, Winding } from '../domain/types'
const props = defineProps<{ desk: Desk; readonly: boolean; issues: Diagnostic[]; alternatives: Machine[] }>()
defineEmits<{ replace: [machine: Machine] }>()
const input = computed(() => shown(props.desk))
const locked = computed(() => props.readonly || labLocked(props.desk.lab, 'windings'))
const initial = (w: Winding) => props.desk.c.committed.windings.find((k) => k.id === w.id)
function update(id: string, patch: Partial<Winding>) {
  if (!locked.value) editWinding(props.desk.c, id, patch)
}
function revert(w: Winding) {
  const original = initial(w)
  if (original) update(w.id, { sign: original.sign, turns: original.turns, terminals: original.terminals })
}
</script>
<template>
  <div class="coils">
    <p class="hint" v-if="locked">历史回看或实验锁定期间，绕组只供核对。</p>
    <p class="hint" v-else>
      按绕组标识单独修改。匝向反转时须同时对调首末端，保持外部参考极性。匝数改变后请核对槽满率和等效参数。
    </p>
    <article v-for="w of input.windings" :key="w.id">
      <header>
        <strong>{{ w.name }}</strong><code>{{ w.id }}</code
        ><span>{{ w.limb ? '铁芯柱 ' + w.limb : w.sides?.length ? w.sides.length + ' 条槽边' : '' }}</span>
        <button class="quiet" :disabled="locked" @click="revert(w)"><RotateCcw :size="14" /> 还原本组</button>
      </header>
      <div class="row" v-if="w.terminals.length">
        <label
          >匝数
          <input
            :aria-label="w.name + '匝数'"
            type="number"
            min="1"
            max="1000000"
            :value="w.turns || ''"
            :disabled="locked"
            @input="update(w.id, { turns: Number(($event.target as HTMLInputElement).value) })"
        /></label>
        <label
          >方向
          <select
            :aria-label="w.name + '方向'"
            :value="w.sign"
            :disabled="locked"
            @change="update(w.id, { sign: Number(($event.target as HTMLSelectElement).value) as 1 | -1 })"
          >
            <option value="1">正向</option>
            <option value="-1">反向</option>
          </select></label
        >
        <span>引出端 {{ w.terminals.join(' → ') }}</span>
        <button :disabled="locked" @click="update(w.id, { terminals: [...w.terminals].reverse() })">
          <ArrowLeftRight :size="14" /> 对调
        </button>
        <span class="old"
          >原 {{ initial(w)?.turns }} 匝 · {{ initial(w)?.sign === 1 ? '正向' : '反向' }} ·
          {{ initial(w)?.terminals.join(' → ') }}</span
        >
      </div>
      <p>{{ w.verified ? w.note : '未核验端部，不启用完整连接。' }}</p>
      <p class="error" v-for="d of issues.filter((d) => d.field === w.id)" :key="d.message" role="alert">
        {{ d.message }} {{ d.remedy }}
      </p>
      <details v-if="w.sides?.length">
        <summary>查看线圈、层号与电流方向</summary>
        <div class="sides">
          <div v-for="side of w.sides" :key="side.slot + '-' + side.layer">
            {{ side.coil }} · 槽 {{ side.slot }} · 第 {{ side.layer }} 层 ·
            {{ side.sign * w.sign === 1 ? '⊙ +Z' : '⊗ −Z' }}
          </div>
        </div>
      </details>
    </article>
    <h3>可替换总成</h3>
    <p v-if="!alternatives.length">
      {{
        desk.machine.kind === 'im'
          ? '本配置为闭合笼型转子，无外接转子电阻端口。'
          : desk.machine.kind === 'dc'
            ? '单套励磁绕组允许他励、并励，缺少串励绕组，不能组成复励。'
            : '当前设备没有其他已核验的兼容总成。'
      }}
    </p>
    <button
      v-for="other in alternatives"
      :key="other.id + '@' + other.revision"
      :disabled="locked"
      @click="$emit('replace', other)"
    >
      预览 {{ other.name }} · {{ other.variant }} 电磁总成 · {{ other.id }}@{{ other.revision }}
      <ChevronRight :size="16" />
    </button>
  </div>
</template>
<style scoped>
.hint {
  padding: 9px;
  background: var(--soft);
  border-radius: 8px;
}
article {
  padding: 12px 0;
  border-bottom: 1px solid var(--line);
}
.row,
header,
label {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
header {
  margin-bottom: 6px;
}
header button {
  margin-left: auto;
  font-size: 13px;
}
header code,
header span,
p,
.old,
summary,
.sides {
  font-size: 13px;
  color: var(--muted);
}
.old {
  margin-left: auto;
}
p,
summary,
h3 {
  margin: 8px 0;
}
p.error {
  color: var(--danger);
}
input {
  width: 90px;
}
.sides {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 5px;
  padding: 8px;
  background: #f6f9fc;
}
</style>
