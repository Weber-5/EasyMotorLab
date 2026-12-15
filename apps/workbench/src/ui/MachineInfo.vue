<script setup lang="ts">
import { computed } from 'vue'
import { BadgeCheck, CircleAlert, ClipboardList } from '@lucide/vue'
import { familyNames, evidenceNames, type Inspection } from '../domain/catalog'
import { labTask } from '../lab'
import { quantities } from '../electrical'
import { thumbnail } from './library'
const props = defineProps<{ check: Inspection }>()
const m = computed(() => props.check.machine)
const meta = computed(() => (m.value ? quantities(m.value.kind) : {}))
const groups = {
  operation: '运行条件',
  model: '等效参数',
  geometry: '几何',
  material: '材料',
  source: '独立场源',
  mesh: '网格',
}
const ratingLabels: Record<string, string> = { lvVoltage: '低压额定电压', lvCurrent: '低压额定电流' }
</script>
<template>
  <section class="info">
    <div v-if="check.errors.length" class="warning" role="alert">
      <strong>预检未通过 · 有效设备保持原样</strong>
      <p v-for="(e, i) in check.errors.slice(0, 10)" :key="i">
        {{ e.field }} · {{ e.message }} {{ e.remedy }}
      </p>
    </div>
    <template v-if="m">
      <div class="identity">
        <img v-if="check.redistributable" :src="thumbnail(m)" alt="" />
        <div>
          <div class="name">
            <h2>{{ m.name }}</h2>
            <code>{{ m.id }} @ {{ m.revision }}</code>
          </div>
          <p>{{ familyNames[m.family] }} · {{ m.variant }} · {{ m.topology }}</p>
          <p>{{ m.source }}</p>
          <p :class="check.redistributable ? 'verified' : 'limited'">
            <component :is="check.redistributable ? BadgeCheck : CircleAlert" :size="16" />
            {{ check.redistributable ? '内置教学资产 · 已核对来源' : '本地设备 · 不随软件分发' }} ·
            {{ m.dimensional ? '尺寸来自设备定义' : '仅比例示教' }}
          </p>
        </div>
      </div>
      <div class="warning" v-if="check.notices.length || Object.keys(check.restricted).length">
        <p v-for="note of check.notices" :key="note">{{ note }}</p>
        <p v-for="(note, view) of check.restricted" :key="view">{{ view }} · {{ note }}</p>
      </div>
      <h3><ClipboardList :size="17" /> {{ check.restricted.lab ? '实验受限' : labTask(m).name }}</h3>
      <div class="ratings">
        <span v-for="(v, key) in m.ratings" :key="key"
          >{{ meta[key]?.label ?? ratingLabels[key] ?? key }}
          <b>{{ Number(v.toFixed(3)) }} {{ meta[key]?.unit ?? (key === 'lvVoltage' ? 'V' : 'A') }}</b></span
        >
      </div>
      <ul>
        <li v-for="line in [...m.assumptions, ...m.limits]" :key="line">{{ line }}</li>
      </ul>
      <details open>
        <summary>证据与适用范围</summary>
        <div v-for="e in m.evidence" :key="e.scope" class="scope">
          <b>{{ e.level }} {{ evidenceNames[e.level] }}</b
          ><span>{{ e.scope }}</span>
        </div>
      </details>
      <details>
        <summary>装配清单 · {{ m.parts.length }} 项 · {{ m.frame }}</summary>
        <table>
          <thead>
            <tr>
              <th>部件 / 标识</th>
              <th>父级 / 网格节点</th>
              <th>角色与运动</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in m.parts" :key="p.id">
              <td>
                {{ p.name }}<br /><code>{{ p.id }}</code>
              </td>
              <td>
                {{ p.parentId ?? '装配原点' }}<br /><code>{{ p.nodes.join('、') }}</code>
              </td>
              <td>{{ p.rotating ? '随轴旋转' : '静止' }} · {{ p.role }}</td>
            </tr>
          </tbody>
        </table>
      </details>
      <details>
        <summary>绕组与端子 · {{ m.windings.length }} 组 · {{ m.ports.length }} 个端口</summary>
        <table>
          <thead>
            <tr>
              <th>绕组</th>
              <th>匝数与方向</th>
              <th>端子</th>
              <th>连接说明</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="w in m.windings" :key="w.id">
              <td>{{ w.name }}</td>
              <td>{{ w.turns }} 匝 · {{ w.sign > 0 ? '正向' : '反向' }}</td>
              <td>{{ w.terminals.join(' → ') || '无外接' }}</td>
              <td>{{ w.verified ? w.note : '缺少拓扑依据' }}</td>
            </tr>
          </tbody>
        </table>
        <p v-for="p in m.ports" :key="p.id">
          {{ p.id }} · {{ p.name }} · {{ p.polarity }} · {{ p.direction }}
        </p>
      </details>
      <details>
        <summary>物理区域与跨视图关系</summary>
        <p>{{ m.regions.join(' · ') }}</p>
        <p v-for="b in m.bindings" :key="b.id">
          <b>{{ b.elements.join(' · ') || b.id }}</b
          >　{{ b.note }}
        </p>
      </details>
      <details>
        <summary>尺寸、材料与允许工况 · {{ m.fields.length }} 项</summary>
        <table>
          <thead>
            <tr>
              <th>分组</th>
              <th>物理量</th>
              <th>预设值</th>
              <th>允许范围或条件</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="f in m.fields" :key="f.key">
              <td>{{ groups[f.group] }}</td>
              <td>{{ f.label }}</td>
              <td>
                {{ m.dimensional || f.group !== 'geometry' ? (m.defaults[f.key] ?? '未提供') : '比例' }}
                {{ f.unit }}
              </td>
              <td>
                {{ f.options?.map((o) => o.label).join('、') ?? (f.min ?? '−∞') + ' 至 ' + (f.max ?? '+∞') }}
                {{ f.note }}
              </td>
            </tr>
          </tbody>
        </table>
        <p>提交时还会检查接法、尺寸间隙、材料与模型适用域。瞬时场源和稳态有效值分别给定。</p>
      </details>
    </template>
  </section>
</template>
<style scoped>
.info {
  font-size: 13px;
  overflow-wrap: anywhere;
}
.identity,
.name,
.scope,
h3,
.verified,
.limited {
  display: flex;
  align-items: center;
  gap: 12px;
}
.identity {
  padding: 14px 18px;
  background: #f0f6ff;
  border-radius: 10px;
  gap: 22px;
}
.identity img {
  width: 125px;
  height: 100px;
  object-fit: contain;
}
.name {
  flex-wrap: wrap;
}
.name code,
p,
li {
  color: var(--muted);
}
p,
li {
  margin: 5px 0;
}
li {
  padding-left: 3px;
}
ul {
  padding-left: 18px;
}
.verified {
  color: var(--good);
}
.limited,
.warning p {
  color: var(--accent);
}
.warning {
  padding: 10px 15px;
  background: #fff8ec;
  border-radius: 9px;
  margin: 12px 0;
}
h3 {
  margin: 15px 0 9px;
}
.ratings {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.ratings span {
  border-radius: 8px;
  border: 1px solid var(--line);
  padding: 6px 10px;
}
.ratings b {
  margin-left: 6px;
}
details {
  border-top: 1px solid var(--line);
  padding: 9px 0;
}
summary {
  font-weight: 600;
  font-size: 14px;
}
.scope {
  margin: 7px 0;
  color: var(--muted);
}
.scope b {
  min-width: 128px;
  color: var(--blue);
}
table {
  border-collapse: collapse;
  width: 100%;
  margin: 9px 0;
}
th {
  background: var(--soft);
}
td,
th {
  text-align: left;
  border-bottom: 1px solid var(--line);
  padding: 6px;
  max-width: 320px;
}
</style>
