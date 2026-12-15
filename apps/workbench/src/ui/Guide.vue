<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  ArrowUpRight,
  BookOpen,
  Boxes,
  CircuitBoard,
  FileArchive,
  FlaskConical,
  Keyboard,
  Magnet,
  Wrench,
} from '@lucide/vue'
import type { Workspace } from '../domain/workspace'
import type { ViewId } from '../domain/types'
import { review } from '../domain/workspace'
import { machineKey, lookup } from '../domain/identity'
import { machineLabel } from './library'
import { lessonFor, lessonCheck } from './lessons'

const props = defineProps<{ work: Workspace; home: boolean }>()
const emit = defineEmits<{ enter: [string]; go: [ViewId] }>()
const topics = [
  { id: 'start', name: '第一次做实验', icon: BookOpen },
  { id: 'assembly', name: '三维拆装', icon: Boxes },
  { id: 'field', name: '磁场取样', icon: Magnet },
  { id: 'electrical', name: '电路与相量', icon: CircuitBoard },
  { id: 'lab', name: '实验导学', icon: FlaskConical },
  { id: 'files', name: '文件与预设', icon: FileArchive },
  { id: 'keys', name: '键盘操作', icon: Keyboard },
  { id: 'fix', name: '常见问题', icon: Wrench },
] as const
type Topic = (typeof topics)[number]['id']
const active = props.work.active
const current = active ? props.work.sessions[active] : undefined
const topic = ref<Topic>(props.home ? 'start' : (current?.view ?? 'start'))
const page = ref<HTMLElement>()
const key = ref(active ?? '')
const machine = computed(() => lookup(props.work.library, key.value))
const desk = computed(() => props.work.sessions[key.value])
const lesson = computed(() => (machine.value ? lessonFor(machine.value) : undefined))
const row = computed(() => {
  const d = desk.value
  if (!d || d.reviewRunId) return
  return d.reviewId ? review(d) : d.lab.records.at(-1)
})
const outcome = computed(() => (machine.value ? lessonCheck(machine.value, row.value) : undefined))
const shortcuts = [
  ['F1', '打开当前页指南。Esc 返回原来的位置。'],
  ['Tab / Shift + Tab', '前后移动焦点。Enter 激活按钮，空格切换复选框。'],
  ['F6 / Shift + F6', '在页签、画面、属性栏、设备选择与顶栏间移动。'],
  ['F8', '折叠或展开属性栏。窄屏时可为画面留出更多空间。'],
  ['Ctrl + 1 至 4', '依次打开三维结构、二维磁场、电路与相量、模拟实验室。'],
  ['← → / Home / End', '页签获得焦点时切换到相邻、首个或最后一个页面。'],
  ['方向键 / Shift + 方向键', '装配画布获得焦点时旋转或平移。'],
  ['+ / − ，[ / ]', '在装配画布中缩放或逐步拆装。Home 复位，Esc 取消选择。'],
  ['Ctrl + Enter', '在工作台提交通过校验的草稿。运行中的实验会重新计算。'],
  ['Ctrl + S / Ctrl + O', '另存项目或打开本地项目。'],
]
const destination: Record<ViewId, string> = {
  assembly: '三维结构',
  field: '二维磁场',
  electrical: '电路与相量',
  lab: '模拟实验室',
}
const location = computed(() => (topic.value in destination ? (topic.value as ViewId) : undefined))
watch(topic, () => {
  if (page.value) page.value.scrollTop = 0
})
</script>
<template>
  <div class="guide">
    <nav aria-label="指南目录">
      <button
        v-for="item in topics"
        :key="item.id"
        :class="topic === item.id ? 'active' : 'quiet'"
        :aria-current="topic === item.id ? 'page' : undefined"
        @click="topic = item.id"
      >
        <component :is="item.icon" :size="16" />{{ item.name }}
      </button>
    </nav>
    <article ref="page" tabindex="0" aria-label="操作说明">
      <template v-if="topic === 'start'">
        <h3>第一次做实验</h3>
        <p>
          从设备库选择一台设备。先给出自己的预测，再用两组读数检验它。四页共享同一台设备，右侧属性栏会随操作改变。
        </p>
        <ol>
          <li>在“三维结构”里找到绕组和铁芯。点击“查看电气解释”，把实物和电路符号对起来。</li>
          <li>在“模拟实验室”写下预测。保留指导接线，依次选择“检查实验”“启动实验”“记录数据”。</li>
          <li>只改一个自变量，提交并重算，再记录第二个点。选中曲线上的点，按 F1 可以复核本次的读数。</li>
        </ol>
        <p class="scope">
          所有接线均为软件内的虚拟连接。教学模型未经实机标定，不用于实物接线、选型或保护整定。
        </p>
        <button class="primary" @click="topic = 'lab'">查看四类设备的实验导学</button>
      </template>
      <div v-if="topic === 'start' || topic === 'lab'" class="lesson-select">
        <label
          >选择导学设备
          <select aria-label="选择导学设备" v-model="key" @change="topic = 'lab'">
            <option value="">选择一个机型查看操作步骤</option>
            <option v-for="m in work.library" :key="machineKey(m)" :value="machineKey(m)">
              {{ machineLabel(m) }}
            </option>
          </select>
        </label>
      </div>
      <section class="lesson-card" v-if="topic === 'lab' && lesson">
        <h3>{{ lesson.name }}</h3>
        <strong class="question">{{ lesson.question }}</strong>
        <p class="equation">{{ lesson.equation }}</p>
        <div v-if="outcome" class="worked">
          <strong
            >{{ desk?.reviewId ? '回看' : '最近采点' }} · 记录 #{{ outcome.sequence }} · 工况 r{{
              row?.run.snapshot.revision
            }}</strong
          >
          <p>
            {{ outcome.expression }} ≈ <b>{{ outcome.display }}</b>
          </p>
          <small>{{ outcome.explanation }} 代入项为显示近似值，复算使用原始精度。</small>
        </div>
        <p v-else-if="row && !row.valid" class="scope">
          记录 #{{ row.sequence }} 是异常尝试，本次不代入公式。{{ row.reason }}
        </p>
        <p v-else class="scope">回看一条合格记录，再按 F1，这里将显示该记录的代入计算。</p>
        <ol>
          <li v-for="step in lesson.procedure" :key="step">{{ step }}</li>
        </ol>
        <details>
          <summary>观察要点与课后问题</summary>
          <p>{{ lesson.explanation }}</p>
          <ul>
            <li v-for="item in lesson.review" :key="item">{{ item }}</li>
          </ul>
        </details>
      </section>
      <p v-else-if="topic === 'lab'">选择一台设备查看实验任务。查看指南不会修改工况，也不会自动采点。</p>
      <template v-if="topic === 'assembly'">
        <h3>从零件追到它的作用</h3>
        <p v-if="lesson" class="scope">{{ lesson.locate }}</p>
        <ol>
          <li>
            拖动模型旋转，滚轮缩放，按住 Shift 拖动平移。下方滑杆控制展开比例，左右箭头按装配顺序逐步移动。
          </li>
          <li>
            选择部件树里的名称，或点击模型。其余部件变为半透明。用“隔离”单独看，用“恢复原状”结束临时显现。
          </li>
          <li>
            用剪刀图标改变剖切法向、位置和保留侧。剖切只裁掉表面，不能用来测量导体面积。用“复位”返回装配零位。
          </li>
        </ol>
        <h4>绕组与总成</h4>
        <p>
          打开工况编辑器，切到“绕组与总成”。改匝向时要一并对调首末端。变更极数或槽数后核对相带和回边，缺少端部依据时只解释有效导体。
        </p>
        <p>换总成时按完整预设载入，原设备的参数和记录保留。模型外观的导线圈数只作示意，匝数以绕组表为准。</p>
      </template>
      <template v-else-if="topic === 'field'">
        <h3>沿同一条路径比较磁密</h3>
        <p class="scope">
          二维场采用独立给定电流。实验室的带载读数不会自动成为这里的电流源。给定 0 A 表示电流为零。
        </p>
        <ol>
          <li>
            核对区域、材料和导体方向。⊙ 表示出纸面，⊗ 表示入纸面，⊖ 表示零电流。区分绕向与当前实际电流方向。
          </li>
          <li>
            计算磁场。底色是三角形内的磁密模值 |B|，单位 T。磁力线是磁矢势 A<sub>z</sub> 的等值线。
            查看色阶截断面积，切勿把尖角峰值当成饱和判据。
          </li>
          <li>
            在路径采样旁打开设置。旋转设备可取气隙中线 Br 或切向
            Bt，变压器按毫米填写窗口折点。沿原路径反向行进会改变切向正方向。
          </li>
          <li>
            固定对照后只改变网格加密倍数，再次计算。比较同一分量、同一路径的误差。缺参考时不显示独立软件误差。
          </li>
        </ol>
        <h4>机械位置与时间</h4>
        <p>
          电角增量等于机械角增量乘极对数。位置扫描逐角重新求解，步长决定空间分辨率。播放速度用于观察，没有运动方程就不能据此推算真实转速。
        </p>
      </template>
      <template v-else-if="topic === 'electrical'">
        <h3>按符号和方向核对读数</h3>
        <p v-if="lesson" class="equation">{{ lesson.equation }}</p>
        <p>
          所有电动工况都把流入设备的电流取正。点击电阻、漏抗或有关读数，在右栏可以查到实体、分布效应或数学等值的区别。
        </p>
        <h4>交流相量</h4>
        <p>
          以余弦和每相有效值为准，逆时针为角度正方向。星形接法的相电压为线电压除以
          √3。三角形接法的线电流由两条支路电流相减得到。
        </p>
        <p>
          在“运行相量”中换到任一非零参考轴，选择“逐段”检查端点。电阻压降沿电流方向，正电抗压降超前
          90°。电压和电流各用自己的标尺。数值太小可选择该段再放大。
        </p>
        <h4>功率和损耗</h4>
        <p>
          吸收无功为正。直流机看端电压平衡与功率流。同步机的励磁铜损单列。异步机的机械转换等效电阻只表示能量转换。变压器的实际端号与折算侧分别查看。
        </p>
      </template>
      <template v-else-if="topic === 'files'">
        <h3>保存、复制和分享</h3>
        <dl>
          <dt>项目 .emlab</dt>
          <dd>
            保留原始场网格、测点、预测、备注和草稿。换机时可保留当前草稿。保存前等待计算完成或单独取消。重开后先重新检查实验。
          </dd>
          <dt>自建预设</dt>
          <dd>
            在“全部参数”中选“另存为教学预设”，核对额定量与修订。新设备不会带走测量答案。点击设备名称可导出自建预设或移除本机库副本。
          </dd>
          <dt>设备包与旧配置</dt>
          <dd>
            用“导入设备”预检
            JSON。迁移旧参数请选“只读迁移旧配置”，检查未识别项和单位。永磁机不会被自动当成电励磁机。
          </dd>
          <dt>实验 CSV / JSON</dt>
          <dd>
            CSV 适合制表，JSON
            保留复数端点与计算条件。默认省略个人信息、预测和自由文本。选择附加备注前请核对隐私。独立磁场按运行、帧和路径另行导出。
          </dd>
        </dl>
        <p class="scope">项目与设备包可能包含自定名称和文字。需要匿名复核时，使用默认的数据导出选项。</p>
      </template>
      <template v-else-if="topic === 'keys'">
        <h3>键盘操作</h3>
        <dl>
          <template v-for="[shortcut, action] in shortcuts" :key="shortcut"
            ><dt>
              <kbd>{{ shortcut }}</kbd>
            </dt>
            <dd>{{ action }}</dd></template
          >
        </dl>
      </template>
      <template v-else-if="topic === 'fix'">
        <h3>找出卡在哪一步</h3>
        <dl>
          <dt>不能提交</dt>
          <dd>
            展开提示所列字段，核对原值、单位、范围和接法。隐藏字段保留的错误可单独恢复。绕组反向时检查首末端。不要用
            0 代替空白。
          </dd>
          <dt>不能采点</dt>
          <dd>
            先退出历史回看，检查虚拟接线、量程和任务条件。更改工况后提交并重新求解。超量程和无解时可保存异常尝试，修正后再测。
          </dd>
          <dt>没有场图</dt>
          <dd>
            分别检查气隙或窗口、材料、独立电流源和网格。扫描计划改变后重新计算。旧结果可在“计算与对照”里回看。
          </dd>
          <dt>图形加速不可用</dt>
          <dd>软件会自动改用正投影。选中部件和实验数据保留。在设置中可以启用软件正投影或切回图形加速。</dd>
          <dt>计算模块失效</dt>
          <dd>
            在设置中选择“重新检查”。若仍失败，用完整安装包修复。内置计算不依赖 FEMM、Python 或开发服务器。
          </dd>
          <dt>无法保存</dt>
          <dd>
            关闭占用目标文件的软件，或改选可写目录。保留原项目副本。损坏或来自更高主版本的文件只能查阅能够识别的部分。
          </dd>
        </dl>
      </template>
      <div class="route" v-if="location && machine">
        <button v-if="home || key !== work.active" class="primary" @click="emit('enter', key)">
          打开所选设备 <ArrowUpRight :size="16" />
        </button>
        <button v-else class="primary" @click="emit('go', location)">
          进入{{ destination[location] }} <ArrowUpRight :size="16" />
        </button>
      </div>
    </article>
  </div>
</template>
<style scoped>
.guide {
  display: grid;
  grid-template-columns: 170px minmax(0, 1fr);
  height: clamp(290px, 64vh, 570px);
  min-height: 0;
  gap: 24px;
}
article,
nav {
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 4px;
}
nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
  border-right: 1px solid var(--line);
  padding-right: 16px;
}
nav button {
  justify-content: flex-start;
  padding: 9px;
  gap: 10px;
  flex: none;
}
nav button.active {
  font-weight: 650;
}
nav button.active:after {
  content: '';
  height: 6px;
  width: 6px;
  border-radius: 50%;
  background: currentColor;
  margin-left: auto;
}
article {
  padding-right: 16px;
  line-height: 1.75;
}
h3 {
  font-size: 21px;
  line-height: 1.45;
  margin-bottom: 10px;
}
h4 {
  font-size: 15px;
  margin: 18px 0 4px;
}
.question {
  font-weight: 550;
  color: var(--muted);
}
p,
li,
dd {
  color: var(--muted);
}
p {
  margin-bottom: 12px;
}
ol,
ul {
  padding-left: 24px;
  margin: 12px 0 16px;
}
li {
  padding: 2px 4px;
  margin: 5px 0;
}
li::marker {
  font-weight: 700;
  color: var(--blue);
}
dl {
  display: grid;
  grid-template-columns: minmax(125px, 26%) 1fr;
  gap: 8px 14px;
  align-items: baseline;
}
dt {
  font-weight: 600;
}
dd {
  margin: 0;
  padding: 5px 0 9px;
  border-bottom: 1px solid var(--line);
}
kbd {
  padding: 3px 5px;
  background: #f2f5fa;
  border: 1px solid var(--line);
  border-radius: 5px;
  font:
    13px/2.1 'Segoe UI',
    'Microsoft YaHei',
    sans-serif;
}
.lesson-select {
  margin: 12px 0 18px;
}
.lesson-select label {
  display: flex;
  align-items: center;
  color: var(--muted);
  gap: 14px;
  font-size: 13px;
}
select {
  flex: 1;
  color: var(--ink);
  padding: 7px 10px;
}
.scope,
.worked,
.equation {
  border-radius: 9px;
  padding: 10px 14px;
  background: var(--soft);
  color: #143b72;
  margin: 12px 0;
}
.worked {
  background: #eaf7f5;
  color: #075a48;
}
.worked p {
  color: inherit;
  margin: 4px 0;
  font-variant-numeric: tabular-nums;
}
.worked small {
  font-size: 13px;
}
.equation {
  font-size: 15px;
  font-family: 'Cambria Math', 'Segoe UI', 'Microsoft YaHei', sans-serif;
}
summary {
  color: var(--blue);
  font-weight: 550;
}
.route {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  margin-top: 16px;
}
@media (max-width: 930px) {
  .guide {
    grid-template-columns: 145px minmax(0, 1fr);
    gap: 12px;
  }
  nav button {
    padding: 7px;
    gap: 5px;
    font-size: 13px;
  }
}
</style>
