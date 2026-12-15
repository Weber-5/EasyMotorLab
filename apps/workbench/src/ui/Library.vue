<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  ArrowRight,
  BookOpen,
  Box,
  ChevronRight,
  CircleCheck,
  FilePlus2,
  FlaskConical,
  FolderOpen,
  Grid2X2,
  Search,
  X,
} from '@lucide/vue'
import { machineKey } from '../domain/identity'
import { familyNames, inspect } from '../domain/catalog'
import type { Workspace } from '../domain/workspace'
import { labTask } from '../lab'
import { machineLabel, thumbnail } from './library'

const props = defineProps<{ work: Workspace }>()
const emit = defineEmits<{ enter: [key: string]; inspect: [key: string]; import: []; open: []; help: [] }>()
const query = ref('')
const family = ref('all')
function clearFilters() {
  query.value = ''
  family.value = 'all'
}
const machines = computed(() =>
  props.work.library.map((m) => ({ machine: m, key: machineKey(m), check: inspect(m) })),
)
const visible = computed(() =>
  machines.value.filter(({ machine: m }) => {
    const label = [m.name, m.id, m.revision, m.variant, familyNames[m.family], labTask(m).name].join(' ')
    return (
      (family.value === 'all' || m.family === family.value) &&
      label.toLowerCase().includes(query.value.trim().toLowerCase())
    )
  }),
)
const stats = computed(() => Object.values(props.work.sessions).reduce((a, s) => a + s.lab.records.length, 0))
</script>
<template>
  <main class="library">
    <div class="catalog">
      <div class="overline"><Grid2X2 :size="17" /> 设备库 <span /> {{ machines.length }} 台教学设备</div>
      <div class="title-row">
        <div>
          <h1>选择实验设备</h1>
          <p>进入工作台后，可在结构、磁场、电路与实验之间切换。</p>
        </div>
        <div class="actions">
          <button @click="emit('import')"><FilePlus2 :size="17" /> 导入设备</button>
          <button class="primary" @click="emit('open')"><FolderOpen :size="17" /> 打开项目</button>
        </div>
      </div>
      <div class="filters">
        <nav aria-label="按类型筛选">
          <button
            v-for="(name, id) of { all: '全部', ...familyNames }"
            :key="id"
            :class="{ active: family === id }"
            :aria-pressed="family === id"
            @click="family = id"
          >
            {{ name }}
          </button>
        </nav>
        <div class="search">
          <Search :size="16" />
          <input v-model="query" placeholder="搜索机型或实验" aria-label="搜索机型或实验" />
          <button v-if="query" class="icon quiet" aria-label="清空搜索" @click="query = ''">
            <X :size="16" />
          </button>
        </div>
      </div>
      <div v-if="visible.length" class="entries">
        <article v-for="{ machine: m, key, check } of visible" :key="key" class="panel">
          <button
            class="entry"
            :aria-label="'进入' + machineLabel(m)"
            :data-device="key"
            @click="emit('enter', key)"
          >
            <span class="picture">
              <span class="picture-top"
                ><b>{{ familyNames[m.family] }}</b>
                <span v-if="work.sessions[key]" class="opened">已打开</span
                ><span v-else>v{{ m.revision }}</span></span
              >
              <img v-if="!check.restricted.assembly && check.redistributable" :src="thumbnail(m)" alt="" />
              <Box v-else :size="80" :stroke-width="0.9" color="#6185bf" />
            </span>
            <span class="entry-copy">
              <strong>{{ m.name }}</strong>
              <span class="variant">{{ m.variant }}</span>
              <span class="experiment"
                ><FlaskConical :size="16" /> {{ check.restricted.lab ? '查看可用资料' : labTask(m).name }}
                <ArrowRight :size="17"
              /></span>
            </span>
          </button>
          <button class="details" @click="emit('inspect', key)" :aria-label="m.name + '的设备资料'">
            <span>{{ key }}</span> <ChevronRight :size="15" />
          </button>
        </article>
      </div>
      <section v-else class="panel nothing">
        <Box :size="40" />
        <h2>{{ machines.length ? '没有匹配的设备' : '设备库为空' }}</h2>
        <button v-if="machines.length" @click="clearFilters">清除筛选</button>
        <button v-else @click="emit('import')">导入教学设备包</button>
      </section>
      <div class="lower">
        <div v-if="stats" class="resume">
          <strong>当前项目 · {{ stats }} 条实验记录</strong>
          <button
            v-for="s of Object.values(work.sessions).filter((v) => v.lab.records.length)"
            :key="machineKey(s.machine)"
            @click="emit('enter', machineKey(s.machine))"
          >
            {{ s.machine.name }} · {{ s.lab.records.length }}
          </button>
        </div>
        <div v-else class="guide">
          <BookOpen :size="22" />
          <div>
            <strong>第一次做实验</strong>
            <p>选机后进入模拟实验室，填写预测，检查接线与仪表，再启动实验并手动记录。</p>
          </div>
          <button @click="emit('help')">查看操作指南 <ChevronRight :size="15" /></button>
        </div>
      </div>
      <footer>
        <CircleCheck :size="15" /> 内置机型采用合成教学参数，未作实机标定。<span />数据仅保存在本机。
      </footer>
    </div>
  </main>
</template>
<style scoped>
.library {
  height: 100%;
  overflow: auto;
  background: radial-gradient(ellipse 85% 55% at 45% 0%, #e4efff, transparent), #f2f6fc;
}
.catalog {
  width: min(1480px, 93%);
  margin: 0 auto;
  padding: clamp(28px, 6vh, 84px) 0 22px;
}
.title-row,
.actions,
.filters,
nav,
.overline,
.picture-top,
.experiment,
.guide,
.search,
.resume,
footer {
  display: flex;
  align-items: center;
}
.overline {
  font-size: 13px;
  gap: 7px;
  color: #225fae;
  font-weight: 600;
  margin-bottom: 10px;
}
.overline span,
footer span {
  width: 1px;
  height: 13px;
  background: #b9c8dd;
  margin: 0 4px;
}
.title-row,
.filters,
.picture-top {
  justify-content: space-between;
}
.title-row h1 {
  font-size: clamp(25px, 2.2vw, 36px);
  letter-spacing: -0.5px;
}
.title-row p,
.guide p {
  color: var(--muted);
  margin-top: 6px;
}
.actions {
  gap: 10px;
}
.actions button {
  height: 40px;
  padding: 0 16px;
}
.filters {
  margin: clamp(18px, 3.6vh, 38px) 0 17px;
}
nav {
  gap: 5px;
}
nav button {
  background: transparent;
  border-color: transparent;
  color: var(--muted);
  border-radius: 8px;
  padding: 7px 16px;
}
nav button.active {
  border-color: #c9dcfa;
  background: white;
  color: #074fc9;
  font-weight: 650;
  box-shadow: var(--shadow);
}
.search {
  height: 36px;
  color: var(--muted);
  background: white;
  border: 1px solid #cbd8eb;
  border-radius: 8px;
  padding: 0 10px;
  gap: 8px;
  width: 240px;
}
.search:focus-within {
  outline: 2px solid var(--blue);
}
.search input {
  flex: 1;
  outline: none;
  padding: 0;
  border: 0;
  background: transparent;
}
.entries {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: clamp(12px, 1.25vw, 20px);
}
article {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  transition:
    transform 0.16s,
    box-shadow 0.2s,
    border-color 0.2s;
}
article:has(.entry:hover),
article:focus-within {
  transform: translateY(-3px);
  border-color: #86afea;
  box-shadow: 0 12px 32px #1f45981a;
}
.entry {
  padding: 0;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 0;
  flex: 1;
  border: none;
  overflow: hidden;
  border-radius: 0;
  text-align: left;
}
.entry:hover:enabled {
  background: #fff;
  color: var(--ink);
}
.entry:focus-visible,
.details:focus-visible {
  outline-offset: -3px;
}
.picture {
  background: radial-gradient(ellipse at top, #f3f8ff, #dceafb);
  height: clamp(182px, 16.2vw, 255px);
  position: relative;
  display: grid;
  place-items: center;
  padding-top: 28px;
  isolation: isolate;
}
.picture::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  background:
    linear-gradient(#8aadd51c 1px, transparent 1px), linear-gradient(90deg, #8aadd51c 1px, transparent 1px);
  background-size: 22px 22px;
  mask-image: linear-gradient(transparent, #000);
}
.picture-top {
  position: absolute;
  left: 14px;
  top: 13px;
  right: 14px;
  color: #566b85;
  font-size: 12px;
}
.picture-top b {
  color: #315781;
}
.picture-top .opened {
  color: var(--good);
  font-weight: 600;
}
.picture img {
  position: absolute;
  top: 19%;
  left: 5%;
  width: 90%;
  height: 75%;
  object-fit: contain;
  filter: drop-shadow(0 10px 5px #23487536);
  transition: transform 0.25s;
}
.entry:hover img {
  transform: scale(1.055);
}
.entry-copy {
  flex: 1;
  display: flex;
  flex-direction: column;
  padding: 16px 16px 4px;
}
.entry-copy strong {
  font-size: clamp(16px, 1.23vw, 19px);
  font-weight: 650;
}
.variant {
  color: var(--muted);
  margin: 7px 0 13px;
  font-size: 13px;
  line-height: 1.6;
}
.experiment {
  margin-top: auto;
  color: #1057c9;
  font-size: 13px;
  font-weight: 600;
  gap: 6px;
  padding: 12px 0;
}
.experiment svg:last-child {
  margin-left: auto;
}
.details {
  justify-content: space-between;
  padding: 9px 16px;
  color: var(--muted);
  font:
    12px Consolas,
    monospace;
  border: none;
  border-top: 1px solid #e7edf5;
  border-radius: 0;
  background: #fafcff;
}
.details span {
  text-overflow: ellipsis;
  overflow: hidden;
  white-space: nowrap;
}
.lower {
  margin-top: clamp(16px, 3vh, 32px);
}
.guide,
.resume {
  gap: 16px;
  color: #244972;
  background: #e7effc;
  border: 1px solid #d6e4fa;
  padding: 18px 21px;
  border-radius: 12px;
}
.guide p {
  font-size: 13px;
  margin-top: 4px;
}
.guide button {
  margin-left: auto;
  color: #1552ab;
  border-color: #bcd2f4;
  background: transparent;
}
.resume {
  flex-wrap: wrap;
}
.nothing {
  display: grid;
  justify-items: center;
  gap: 12px;
  padding: 60px;
  color: var(--muted);
}
footer {
  color: var(--muted);
  gap: 6px;
  font-size: 12px;
  padding: 16px 0;
}
footer svg {
  color: var(--good);
}
@media (max-width: 1190px) {
  .entries {
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  }
  .catalog {
    width: 95%;
  }
  nav button {
    padding: 6px 10px;
  }
  .guide {
    gap: 9px;
  }
  .guide button {
    white-space: nowrap;
  }
}
@media (max-height: 800px) {
  .catalog {
    padding-top: 25px;
  }
  .picture {
    height: 184px;
  }
  .guide {
    padding: 13px 16px;
  }
  .filters {
    margin: 17px 0 14px;
  }
  .overline {
    margin-bottom: 5px;
  }
  .entry-copy {
    padding-top: 12px;
  }
}
</style>
