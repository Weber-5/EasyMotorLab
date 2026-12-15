<script setup lang="ts">
import { computed, defineAsyncComponent, ref, onMounted, onBeforeUnmount, shallowRef, watch } from 'vue'
import {
  Activity,
  Boxes,
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  CircuitBoard,
  Download,
  FilePlus2,
  FlaskConical,
  FolderOpen,
  Grid2X2,
  History,
  Info,
  Magnet,
  PanelRight,
  RotateCcw,
  Save,
  Settings2,
  SlidersHorizontal,
  Upload,
  X,
} from '@lucide/vue'
import type { Machine, ViewId } from './domain/types'
import type { Case } from './domain/case'
import { changedKeys, dirty } from './domain/case'
import { machineKey } from './domain/identity'
import { inspect, acceptPack } from './domain/catalog'
import { labTask } from './lab'
import { type Workspace, openDesk } from './domain/workspace'
import { controller } from './ui/controller'
import { useExitGuard } from './ui/exit'
import { focusArea, focusSidebar } from './ui/keyboard'
import FocusHint from './ui/FocusHint.vue'
import { thumbnail, machineLabel, shortName, shipped } from './ui/library'
import { analyses, runLabels } from './runtime/jobs'
import { writeFile } from './io/files'
import { storeImport, storedImport, forgetImport } from './io/library'
import { userPreset } from './domain/presets'
import { encodeProject, decodeProject } from './io/project'
import Library from './ui/Library.vue'
import Dialog from './ui/Dialog.vue'
import MachineInfo from './ui/MachineInfo.vue'
import Parameters from './ui/Parameters.vue'
import Coils from './ui/Coils.vue'
import Related from './ui/Related.vue'
import RunHistory from './ui/RunHistory.vue'
import LicenseText from './ui/LicenseText.vue'
import './workbench.css'

const AssemblyView = defineAsyncComponent(() => import('./assembly/AssemblyView.vue'))
const ElectricalView = defineAsyncComponent(() => import('./electrical/ElectricalView.vue'))
const WiringPanel = defineAsyncComponent(() => import('./lab/WiringPanel.vue'))
const LabView = defineAsyncComponent(() => import('./lab/LabView.vue'))
const FieldView = defineAsyncComponent(() => import('./field/FieldView.vue'))
const ReportView = defineAsyncComponent(() => import('./reports/ReportView.vue'))
const MigrationView = defineAsyncComponent(() => import('./migration/MigrationView.vue'))
const PresetView = defineAsyncComponent(() => import('./ui/PresetView.vue'))
const tabs = [
  { id: 'assembly', label: '三维结构', icon: Boxes },
  { id: 'field', label: '二维磁场', icon: Magnet },
  { id: 'electrical', label: '电路与相量', icon: CircuitBoard },
  { id: 'lab', label: '模拟实验室', icon: FlaskConical },
] as const
const {
  work,
  panel,
  check,
  target,
  nextMachine,
  hideSidebar,
  home,
  desktopMode,
  message,
  danger,
  changed,
  stamp,
  markSaved,
  dispose,
  desk,
  device,
  history,
  record,
  readOnly,
  isDraft,
  issues,
  health,
  verifying,
  checkKernels,
  availability,
  activeSteady,
  activeField,
  staleField,
  current,
  runs,
  pendingCount,
  common,
  alternatives,
  openPage,
  enter,
  info,
  previewPack,
  confirmPack,
  exportPack,
  select,
  setValue,
  setWires,
  run,
  submit,
  resetDraft,
  cancel,
  recall,
  replay,
  useProject,
  fresh,
  samples,
  notice,
  report,
} = controller()
const pickDevice = ref<HTMLInputElement>()
const pickFile = ref<HTMLInputElement>()
const opening = shallowRef<Workspace>()
const operating = ref(false)
const { closing, exit } = useExitGuard(changed, operating, dispose, report)
const totals = computed(() =>
  Object.values(work.value.sessions).reduce(
    (acc, s) => {
      acc.records += s.lab.records.length
      if (dirty(s.c)) acc.drafts++
      return acc
    },
    { records: 0, drafts: 0 },
  ),
)
const canExport = computed(
  () =>
    desk.value?.lab.records.length ||
    desk.value?.runs.some((r) => r.snapshot.analysis !== 'steady' && r.status === 'success'),
)
const count = computed(() => desk.value?.lab.records.length ?? 0)
const changes = computed(() => (desk.value ? changedKeys(desk.value.c) : []))
const activeKey = computed(() => (desk.value ? machineKey(desk.value.machine) : ''))
const canCreate = computed(
  () =>
    !!desk.value &&
    !readOnly.value &&
    ['setup', 'ended'].includes(desk.value.lab.phase) &&
    (shipped(desk.value.machine) || userPreset(desk.value.machine)),
)
const authored = computed(() => check.value?.machine && userPreset(check.value.machine))
function createPreset(machine: Machine) {
  check.value = inspect(machine)
  confirmPack('keep')
}
function forget() {
  if (!check.value?.machine || check.value.redistributable) return
  try {
    forgetImport(check.value.machine)
    close()
    notice('已移除本机库副本。当前项目与磁盘文件保持原样。')
  } catch (e) {
    report(e)
  }
}
const dataStatus = computed(() => {
  if (desk.value?.view === 'field' && staleField.value) return '扫描方案已变化 · 待计算'
  if (history.value) return record.value ? '回看记录 #' + record.value.sequence : '历史运行'
  if (isDraft.value) return '草稿 ' + desk.value?.c.draftId + ' · 待更新'
  if (current.value)
    return analyses[current.value.snapshot.analysis] + ' · ' + runLabels[current.value.status]
  return '尚未计算'
})
function close() {
  panel.value = undefined
}
function openImport() {
  check.value = undefined
  panel.value = 'import'
}
function editor() {
  panel.value = 'edit'
}
function coils() {
  panel.value = 'coils'
}
function options() {
  panel.value = 'settings'
}
function prepareReplacement(m: Machine) {
  nextMachine.value = m
  panel.value = 'replace'
}
function useReplacement() {
  if (!nextMachine.value) return
  const key = machineKey(nextMachine.value)
  enter(key, 'keep')
  if (activeKey.value === key) {
    select(undefined)
    openPage('assembly')
    notice('已切换到匹配的电磁总成与端口。原配置仍可从左栏打开。')
  }
}
function migrated(machine: Machine, c: Case) {
  try {
    const preview = inspect(machine)
    const key = machineKey(machine)
    if (work.value.sessions[key]) throw new Error('此修订已存在，原工况保持不变。')
    const next = openDesk(machine)
    next.c = c
    const library = acceptPack(preview, work.value.library)
    const saved = storeImport(machine)
    work.value.library = library
    work.value.sessions[key] = next
    enter(key, 'keep')
    panel.value = 'edit'
    notice(
      saved ? '已另建本地修订。核对并提交迁移草稿后，可保存为项目。' : '已在本次会话另建草稿。请另存项目。',
    )
  } catch (e) {
    report(e)
  }
}
function chooseFile() {
  pickFile.value?.click()
}
async function read(event: Event, devicePack = false) {
  const field = event.target as HTMLInputElement
  const file = field.files?.[0]
  field.value = ''
  if (!file) return
  operating.value = true
  try {
    if (devicePack) {
      await previewPack(file)
      return
    }
    if (file.size > 512 * 1024 ** 2) throw new Error('项目文件过大。')
    opening.value = decodeProject(new Uint8Array(await file.arrayBuffer()))
    panel.value = 'open'
  } catch (e) {
    close()
    report(e)
  } finally {
    operating.value = false
  }
}
async function save() {
  if (operating.value || !desk.value || work.value.readOnly) return false
  if (pendingCount.value) {
    notice('有任务仍在计算。请等待完成或单独取消后再保存。', true)
    return false
  }
  operating.value = true
  try {
    await new Promise((resolve) => window.setTimeout(resolve, 18))
    const written = stamp.value
    const bytes = encodeProject(work.value)
    if (await writeFile('project', 'EasyMotorLab.emlab', bytes)) {
      markSaved(written)
      if (changed.value) {
        notice('已保存操作开始时的副本。后续修改仍需保存。', true)
        return false
      }
      notice('项目已保存 · 含设备、草稿、原始场数据与实验记录。')
      return true
    }
  } catch (e) {
    report(e)
  } finally {
    operating.value = false
  }
  return false
}
async function saveAndExit() {
  if (await save()) await exit()
}
async function saveBefore(next: () => void) {
  if (await save()) next()
}
function goHome() {
  home.value = true
  close()
}
function openNext() {
  if (!opening.value) return
  useProject(opening.value)
  opening.value = undefined
}
function tabKey(ev: KeyboardEvent, id: ViewId) {
  if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(ev.key)) return
  const next =
    ev.key === 'Home'
      ? 0
      : ev.key === 'End'
        ? tabs.length - 1
        : (tabs.findIndex((t) => t.id === id) + (ev.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length
  ev.preventDefault()
  openPage(tabs[next].id, true)
}
function shortcuts(ev: KeyboardEvent) {
  if (panel.value || operating.value || document.querySelector('dialog[open]')) return
  if (!home.value && desk.value && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
    if (ev.key === 'F6') {
      ev.preventDefault()
      focusArea(ev.shiftKey)
      return
    }
    if (ev.key === 'F8') {
      ev.preventDefault()
      hideSidebar.value = !hideSidebar.value
      focusSidebar(!hideSidebar.value)
      return
    }
  }
  if (ev.key === 'F1') {
    ev.preventDefault()
    panel.value = 'help'
  }
  if (!(ev.ctrlKey || ev.metaKey)) return
  if (ev.key.toLowerCase() === 's') {
    ev.preventDefault()
    void save()
  }
  if (ev.key.toLowerCase() === 'o') {
    ev.preventDefault()
    chooseFile()
  }
  if (!desk.value) return
  if (/^[1-4]$/.test(ev.key)) {
    ev.preventDefault()
    openPage(tabs[Number(ev.key) - 1].id, true)
  }
  if (ev.key === 'Enter' && isDraft.value) {
    ev.preventDefault()
    submit()
  }
}
watch(
  panel,
  (_next, prev) => {
    message.value = ''
    if (prev === 'open') opening.value = undefined
  },
  { flush: 'sync' },
)
onMounted(() => window.addEventListener('keydown', shortcuts))
onBeforeUnmount(() => window.removeEventListener('keydown', shortcuts))
</script>
<template>
  <div class="eml-app">
    <FocusHint />
    <input
      ref="pickDevice"
      type="file"
      hidden
      accept=".json"
      aria-label="选择设备包"
      @change="read($event, true)"
    />
    <input
      ref="pickFile"
      type="file"
      hidden
      accept=".emlab"
      aria-label="打开本地项目"
      @change="read($event)"
    />
    <header class="appbar">
      <button class="brand" aria-label="EasyMotorLab 设备库" @click="goHome">
        <img src="./brand.svg" alt="" /><strong>EasyMotorLab</strong>
      </button>
      <span class="dock-title">电机学虚拟实验室</span>
      <div class="dock-tools" v-if="desk || !work.library.length || work.readOnly">
        <button @click="panel = 'new'" aria-label="新建项目" title="新建项目"><FilePlus2 /></button>
        <button v-if="desk" @click="chooseFile" aria-label="打开项目" title="打开项目 Ctrl+O">
          <FolderOpen /><span>打开</span>
        </button>
        <button
          @click="save"
          v-if="desk"
          :disabled="operating || work.readOnly"
          aria-label="保存项目"
          :title="changed ? '有未保存的内容 · Ctrl+S' : '保存项目 Ctrl+S'"
        >
          <Save /><span>保存</span><i v-if="changed" class="unsaved" />
        </button>
        <button v-if="desk" @click="panel = 'export'" :disabled="!canExport" aria-label="导出数据">
          <Download /><span>导出</span>
        </button>
      </div>
      <span class="air"><i /> 本机离线</span>
      <button @click="panel = 'help'" aria-label="操作指南" title="操作指南 F1">
        <CircleHelp /><span>帮助</span>
      </button>
      <button @click="options" aria-label="设置" title="设置"><Settings2 /></button>
    </header>
    <Library
      v-if="home || !desk || !device"
      :work="work"
      @enter="enter"
      @inspect="info"
      @import="openImport"
      @open="chooseFile"
      @help="panel = 'help'"
    />
    <div v-else class="workbench" :class="{ collapsed: hideSidebar }">
      <nav aria-label="设备选择" class="device-rail panel">
        <button @click="goHome" class="quiet library-link"><Grid2X2 :size="17" />设备库</button>
        <div class="rail-list">
          <button
            v-for="m in work.library"
            :key="machineKey(m)"
            :title="machineLabel(m)"
            :data-device="machineKey(m)"
            :aria-current="machineKey(m) === activeKey ? 'page' : undefined"
            :aria-label="'切换至' + machineLabel(m)"
            @click="enter(machineKey(m))"
          >
            <img v-if="shipped(m)" :src="thumbnail(m)" alt="" />
            <Boxes v-else :size="35" />
            <span>{{ shortName(m) }}</span>
            <small v-if="!shipped(m)">{{ m.revision }}</small>
            <i
              v-if="work.sessions[machineKey(m)] && dirty(work.sessions[machineKey(m)].c)"
              title="保留草稿"
            />
          </button>
        </div>
        <button class="quiet add-machine" aria-label="导入设备" @click="openImport">
          <Upload :size="16" /> 导入
        </button>
      </nav>
      <div class="work-nav panel">
        <div class="tabline">
          <div role="tablist" aria-label="教学视图" class="tabs">
            <button
              v-for="t in tabs"
              role="tab"
              :id="'view-' + t.id"
              :key="t.id"
              :data-view="t.id"
              :aria-selected="desk.view === t.id"
              :tabindex="desk.view === t.id ? 0 : -1"
              @click="openPage(t.id)"
              @keydown="tabKey($event, t.id)"
            >
              <component :is="t.icon" :size="18" />{{ t.label }}
            </button>
          </div>
          <button class="quiet runs-button" aria-label="计算与对照" @click="panel = 'jobs'">
            <History :size="16" />计算与对照 <span>{{ pendingCount || runs.length }}</span>
          </button>
          <button
            class="quiet icon sidebar-toggle"
            :aria-label="hideSidebar ? '展开属性栏' : '折叠属性栏'"
            :title="(hideSidebar ? '展开属性栏' : '折叠属性栏') + ' F8'"
            aria-keyshortcuts="F8"
            :aria-expanded="!hideSidebar"
            @click="hideSidebar = !hideSidebar"
          >
            <PanelRight :size="17" />
          </button>
        </div>
        <div class="context">
          <button
            class="quiet machine-label"
            :title="machineLabel(device)"
            aria-label="设备信息与模型假设"
            @click="info()"
          >
            {{ device.name }}<Info :size="14" />
          </button>
          <span class="revision" :title="device.source"
            >v{{ device.revision }} · {{ shipped(device) ? '教学合成' : '本地预设' }}</span
          >
          <span class="divider"></span>
          <button class="quiet edit-case" @click="editor">
            <SlidersHorizontal :size="14" />{{ history?.snapshot.caseName ?? desk.c.name }} · r{{
              history?.snapshot.revision ?? desk.c.revision
            }}
            <ChevronDown :size="14" />
          </button>
          <button v-if="desk.view === 'assembly'" class="quiet wind" @click="coils">绕组与总成</button>
          <span
            class="data-state"
            :class="{ warn: isDraft || history || current?.status === 'failed' }"
            role="status"
            >{{ dataStatus }}</span
          >
          <button v-if="history" class="restore" @click="recall()">退出回看</button>
          <template v-else-if="isDraft">
            <button class="quiet" @click="resetDraft" aria-label="放弃当前草稿">
              <RotateCcw :size="14" />放弃
            </button>
            <button
              class="primary"
              :disabled="!!issues.length"
              @click="submit"
              title="提交当次修改 Ctrl+Enter"
            >
              提交 · {{ changes.length }}
            </button>
          </template>
        </div>
      </div>
      <template v-if="desk.restrictions[desk.view]">
        <section class="stage panel restricted">
          <CircleAlert :size="34" />
          <h2>当前配置的教学范围受限</h2>
          <p>{{ desk.restrictions[desk.view] }}</p>
          <button @click="info()">查看可用资料与缺件</button>
        </section>
        <aside class="inspector restricted">
          <h3>设备资料</h3>
          <p>{{ device.name }}</p>
          <p>{{ device.source }}</p>
        </aside>
      </template>
      <AssemblyView
        v-else-if="desk.view === 'assembly'"
        :key="activeKey"
        v-bind="common"
        :fallback="work.fallback"
        @select="select"
        @navigate="openPage"
        @graphics="desktopMode = $event"
      />
      <FieldView
        v-else-if="desk.view === 'field'"
        :key="activeKey"
        v-bind="common"
        :run="activeField"
        @run="run"
        @cancel="cancel"
        @edit="setValue"
        @select="select"
        @navigate="openPage"
        @samples="samples"
      >
        <template #parameters
          ><Parameters
            :desk="desk"
            :issues="issues"
            :readonly="readOnly"
            @edit="setValue"
            @commit="submit"
            @discard="resetDraft"
            @inspect="editor"
            @windings="coils"
        /></template>
        <template #related
          ><Related :linked="common.linked" :view="desk.view" :machine="device" @navigate="openPage"
        /></template>
      </FieldView>
      <ElectricalView
        v-else-if="desk.view === 'electrical'"
        :key="activeKey"
        v-bind="common"
        :run="activeSteady"
        @select="select"
        @navigate="openPage"
        @run="run"
        @cancel="cancel"
      >
        <template #related
          ><Related :linked="common.linked" :view="desk.view" :machine="device" @navigate="openPage"
        /></template>
        <template #parameters
          ><Parameters
            :desk="desk"
            :issues="issues"
            :readonly="readOnly"
            @edit="setValue"
            @commit="submit"
            @discard="resetDraft"
            @inspect="editor"
            @windings="coils"
        /></template>
        <template #wiring
          ><WiringPanel
            :input="common.input"
            :machine="device"
            :readonly="readOnly"
            @select="select"
            @wires="setWires"
        /></template>
      </ElectricalView>
      <LabView
        v-else
        :key="activeKey"
        v-bind="common"
        :lab="desk.lab"
        :run="activeSteady"
        :review="record"
        @select="select"
        @edit="setValue"
        @run="run"
        @cancel="cancel"
        @wires="setWires"
        @navigate="openPage"
        @review="recall"
        @export="panel = 'export'"
      >
        <template #related>
          <Related
            v-if="desk.selection?.kind === 'quantity'"
            :linked="common.linked"
            :view="desk.view"
            :machine="device"
            @navigate="openPage"
          />
        </template>
        <template #parameters
          ><Parameters
            :desk="desk"
            :issues="issues"
            :readonly="readOnly"
            @edit="setValue"
            @commit="submit"
            @discard="resetDraft"
            @inspect="editor"
            @windings="coils"
        /></template>
      </LabView>
      <footer class="statusline">
        <span
          ><CircleCheck v-if="!issues.length" :size="14" /><CircleAlert v-else :size="14" />
          <button v-if="availability" class="quiet error" @click="options">{{ availability.message }}</button>
          <button v-else-if="issues.length" class="quiet error" @click="editor">
            {{ issues[0].message }}
          </button>
          <template v-else>{{
            work.readOnly || desk.readOnlyReason
              ? '只读 · 请检查项目提示'
              : isDraft
                ? '已校验，等待提交'
                : device.id + ' @ ' + device.revision
          }}</template>
        </span>
        <span class="scope-note">{{
          history && desk.view === 'field' && history.snapshot.analysis === 'steady'
            ? '历史稳态未附同工况场解，仅示位置'
            : desk.view === 'field'
              ? '独立给定电流 · 线性静磁场'
              : labTask(device).name
        }}</span>
        <span>记录 {{ count }} 条</span>
        <span v-if="desk.view === 'assembly'">{{ desktopMode === 'ortho' ? '软件正投影' : 'WebGL 2' }}</span>
        <span v-else>显示 {{ work.digits }} 位小数</span>
      </footer>
    </div>
    <div v-if="message && !panel && !closing" class="toast" :class="{ danger }" role="status">
      <CircleAlert v-if="danger" :size="17" /><CircleCheck v-else :size="17" />{{ message
      }}<button aria-label="关闭提示" class="quiet icon" @click="message = ''"><X :size="15" /></button>
    </div>
    <div v-if="operating" class="busy" role="status"><Activity :size="22" /> 正在处理本地文件…</div>
    <Dialog v-if="panel === 'info' && check" title="设备资料与模型假设" wide @close="close">
      <MachineInfo :check="check" />
      <p v-if="message" role="status">{{ message }}</p>
      <template #actions>
        <button v-if="check.machine && check.redistributable" @click="exportPack">
          <Download :size="16" /> 导出设备包
        </button>
        <button
          v-if="check.machine && !check.redistributable && storedImport(check.machine)"
          @click="panel = 'forget'"
        >
          从本机库移除
        </button>
        <button v-if="authored" @click="exportPack"><Download :size="16" />导出自建预设</button>
        <button class="primary" @click="close">关闭</button>
      </template>
    </Dialog>
    <Dialog v-if="panel === 'forget' && check?.machine" title="从本机设备库移除？" @close="panel = 'info'">
      <p>
        下次新建项目时不再列出
        {{ machineLabel(check.machine) }}。当前项目中的设备和记录继续保留，已保存的项目与设备包不会修改。
      </p>
      <p v-if="message" class="dialog-note" role="alert">{{ message }}</p>
      <template #actions>
        <button @click="panel = 'info'">取消</button>
        <button @click="forget">确认移除本机副本</button>
      </template>
    </Dialog>
    <Dialog
      v-if="panel === 'import'"
      title="导入教学设备"
      :wide="!!check"
      subtitle="仅解析设备定义，不运行附带代码。确认前不会更改设备库。"
      @close="close"
    >
      <MachineInfo v-if="check" :check="check" />
      <div v-else class="pack-start">
        <button class="primary" @click="pickDevice?.click()"><Upload :size="17" /> 选择设备包 JSON</button>
        <p>可在内置设备的资料页导出样本。导入时核验标识、修订、端口、场区与模型范围。</p>
        <button :disabled="work.readOnly" @click="panel = 'migrate'">只读迁移旧配置</button>
      </div>
      <p v-if="message" class="dialog-note" role="status">{{ message }}</p>
      <template #actions>
        <button @click="close">取消</button>
        <button v-if="check" @click="pickDevice?.click()">重新选择</button>
        <button
          class="primary"
          v-if="check?.machine"
          :disabled="!!check.errors.length || work.readOnly"
          @click="confirmPack()"
        >
          确认接入
        </button>
      </template>
    </Dialog>
    <Dialog v-if="panel === 'migrate'" wide title="只读迁移旧配置" @close="close">
      <MigrationView :library="work.library" @confirm="migrated" @cancel="close" />
      <p v-if="message" class="dialog-note" role="alert">{{ message }}</p>
    </Dialog>
    <Dialog
      v-if="panel === 'jobs'"
      title="计算与对照"
      subtitle="按提交顺序保留每次运行。旧工况可回看，不会覆盖当前读数。"
      wide
      @close="close"
    >
      <RunHistory :runs="runs" :work="work" @cancel="cancel" @replay="replay" />
    </Dialog>
    <Dialog v-if="panel === 'switch' && desk" title="保留未提交的修改？" @close="close">
      <p>
        {{ device?.name }} 的草稿 {{ desk.c.draftId }} 含
        {{ changes.length }} 项修改。已提交的工况和实验记录会保留。
      </p>
      <template #actions>
        <button @click="close">取消换机</button>
        <button @click="enter(target!, 'discard')">放弃草稿并切换</button>
        <button class="primary" @click="enter(target!, 'keep')">保留草稿并切换</button>
      </template>
    </Dialog>
    <Dialog
      v-if="(panel === 'edit' || panel === 'coils') && desk"
      title="工况与结构"
      :subtitle="machineLabel(desk.machine) + '  ·  当前工况 r' + desk.c.revision"
      wide
      @close="close"
    >
      <div class="dialog-nav">
        <button :class="{ active: panel === 'edit' }" @click="editor">全部参数</button>
        <button :class="{ active: panel === 'coils' }" @click="coils">绕组与总成</button>
        <label
          >工况名 <input v-model.trim="desk.c.name" :disabled="readOnly" maxlength="48" aria-label="工况名"
        /></label>
      </div>
      <div v-if="issues.length" class="dialog-note" role="alert">
        <p v-for="(e, i) in issues.slice(0, 6)" :key="i">{{ e.field }} · {{ e.message }} {{ e.remedy }}</p>
      </div>
      <Parameters
        v-if="panel === 'edit'"
        full
        :desk="desk"
        :readonly="readOnly"
        :issues="issues"
        @edit="setValue"
      />
      <Coils
        v-else
        :desk="desk"
        :issues="issues"
        :readonly="readOnly"
        :alternatives="alternatives"
        @replace="prepareReplacement"
      />
      <template #actions>
        <span v-if="isDraft" class="dialog-hint"
          >草稿 {{ desk.c.draftId }} · {{ changes.length }} 项修改 · 旧读数暂不可采点</span
        >
        <button v-if="canCreate" :disabled="!!issues.length" @click="panel = 'preset'">另存为教学预设</button>
        <button v-if="isDraft" @click="resetDraft">放弃草稿</button>
        <button @click="close">{{ isDraft ? '保留草稿' : '关闭' }}</button>
        <button v-if="isDraft" class="primary" :disabled="!!issues.length" @click="submit">
          <Check :size="16" />提交修改
        </button>
      </template>
    </Dialog>
    <PresetView
      v-if="panel === 'preset' && desk && canCreate"
      :desk="desk"
      :library="work.library"
      :error="danger ? message : ''"
      @close="editor"
      @create="createPreset"
    />
    <Dialog v-if="panel === 'replace' && nextMachine && device" title="更换电磁总成" wide @close="coils">
      <p class="dialog-note">
        从 {{ device.variant }} 切换至
        {{
          nextMachine.variant
        }}。装配、绕组、磁路、端口与任务按目标预设载入。已打开过的预设会恢复自己的工况，原机草稿与记录保留。
      </p>
      <MachineInfo :check="inspect(nextMachine)" />
      <template #actions
        ><button @click="coils">返回</button
        ><button class="primary" @click="useReplacement">确认更换总成</button></template
      >
    </Dialog>
    <Dialog v-if="panel === 'new'" title="新建空白项目" @close="close">
      <p>
        此操作会关闭当前项目和计算任务。{{
          changed ? '尚未保存的草稿和记录将丢失，请先保存。' : '已保存的文件不会更改。'
        }}
      </p>
      <p v-if="pendingCount" class="dialog-note">请先等待计算完成或返回工作台取消计算，再保存。</p>
      <p v-if="danger && message" class="dialog-note" role="alert">{{ message }}</p>
      <template #actions>
        <button @click="close" :disabled="operating">取消</button>
        <button :class="{ primary: !changed }" :disabled="operating" @click="fresh">
          {{ changed ? '不保存并新建' : '新建项目' }}
        </button>
        <button
          v-if="changed"
          :disabled="operating || !!pendingCount"
          class="primary"
          @click="saveBefore(fresh)"
        >
          保存后新建
        </button>
      </template>
    </Dialog>
    <Dialog v-if="panel === 'open' && opening" title="打开本地项目" @close="close">
      <p>
        已检查 {{ Object.keys(opening.sessions).length }} 台设备的工况，包含
        {{ Object.values(opening.sessions).reduce((n, v) => n + v.lab.records.length, 0) }}
        条历史记录。重开后须重新检查实验。
      </p>
      <p v-for="w of opening.warnings" :key="w" role="alert" class="dialog-note">{{ w }}</p>
      <p v-if="desk && changed" class="dialog-note">当前项目有未保存内容。打开后将替换当前会话。</p>
      <p v-if="pendingCount" class="dialog-note">请先等待计算完成或返回工作台取消计算，再保存。</p>
      <p v-if="danger && message" class="dialog-note" role="alert">{{ message }}</p>
      <template #actions>
        <button @click="close" :disabled="operating">取消</button>
        <button :class="{ primary: !changed }" :disabled="operating" @click="openNext">
          {{ changed ? '不保存并打开' : opening.readOnly ? '只读打开' : '确认打开' }}
        </button>
        <button
          v-if="changed"
          :disabled="operating || !!pendingCount"
          class="primary"
          @click="saveBefore(openNext)"
        >
          保存后打开
        </button>
      </template>
    </Dialog>
    <Dialog v-if="panel === 'export' && desk" title="导出实验数据" wide @close="close">
      <ReportView :desk="desk" :digits="work.digits" @close="close" />
    </Dialog>
    <Dialog v-if="panel === 'settings'" title="工作台设置" @close="close">
      <div class="settings">
        <label
          >读数显示精度
          <select v-model.number="work.digits" aria-label="读数显示精度">
            <option v-for="n of [2, 3, 4, 5, 6]" :key="n" :value="n">{{ n }} 位小数</option>
          </select></label
        >
        <p>只改变显示，记录、导出和换向判读使用原始数值。</p>
        <label>使用软件正投影 <input type="checkbox" v-model="work.fallback" /></label>
        <p>无 WebGL 时自动启用。关闭此选项可重试图形加速。</p>
        <div class="resource-check">
          离线计算模块 <button :disabled="verifying" @click="checkKernels">重新检查</button>
        </div>
        <p v-if="verifying">正在核对 SHA-256 与 WebAssembly 格式…</p>
        <p v-else-if="health" :class="{ 'dialog-note': !health.field || !health.steady }">
          稳态电气 · {{ health.steady ? '校验通过' : '不可用' }}　二维静磁场 ·
          {{ health.field ? '校验通过' : '不可用' }}<br />
          本机计算无需外部求解器。校验失败时请使用完整包修复。
        </p>
        <button @click="panel = 'licenses'">第三方组件与许可</button>
        <p v-for="w of work.warnings" :key="w" role="alert" class="dialog-note">{{ w }}</p>
      </div>
      <template #actions><button class="primary" @click="close">完成</button></template>
    </Dialog>
    <Dialog v-if="panel === 'licenses'" title="第三方组件与许可" wide @close="options">
      <LicenseText />
    </Dialog>
    <Dialog
      v-if="panel === 'help'"
      title="操作指南"
      subtitle="EasyMotorLab 1.0 · 电机学交互示教与虚拟实验平台"
      @close="close"
    >
      <div class="guide-page">
        <h3>先预测，再记录，最后解释</h3>
        <p>
          选择设备，拖动模型或点击部件树。拆装、隐藏和剖切只改变画面。用方向键旋转、加减号缩放、Home 复位。
        </p>
        <p>
          在二维磁场页设置给定电流，点击计算磁场。磁力线是等磁矢势线，颜色表示单元磁密。静磁快照不能代替带载稳态测量。
        </p>
        <p>
          在电路页核对接法与量纲后计算稳态。点击等效元件可以反查实物或磁路。已知功角和相序时仍要区分电角、机械角和时间相位。
        </p>
        <p>
          在模拟实验室填写预测，核对虚拟接线、锁定变量与仪表。检查通过后启动实验，改变自变量，提交并重算，再记录数据。选择历史记录可回看仪表和电路。
        </p>
        <h3>快捷操作</h3>
        <p>
          Ctrl + 1 至 4 切换页签，Ctrl + Enter 提交工况，Ctrl + S 保存项目，Ctrl + O 打开项目。Tab
          移到下一个控件，Esc 退出对话框。F6 切换操作区，Shift + F6 反向切换，F8 折叠或展开属性栏。
        </p>
        <h3>模型范围</h3>
        <p>
          合成教学设备仅用于虚拟实验。没有实机校准数据，不提供实物接线、操作或保护依据。更改几何后，电气参数仍需独立给定。
        </p>
      </div>
    </Dialog>
    <Dialog v-if="closing" title="退出前保存项目？" @close="closing = false">
      <p>当前项目有未保存的内容，共有 {{ totals.records }} 条实验记录和 {{ totals.drafts }} 份未提交草稿。</p>
      <p v-if="pendingCount" class="dialog-note" role="status">
        还有 {{ pendingCount }} 项计算未完成。请等待或返回工作台取消计算，再保存项目。直接退出会停止计算。
      </p>
      <p v-if="danger && message" class="dialog-note" role="alert">{{ message }}</p>
      <template #actions>
        <button :disabled="operating" @click="closing = false">返回工作台</button>
        <button :disabled="operating" @click="exit">不保存并退出</button>
        <button :disabled="operating || !!pendingCount" class="primary" @click="saveAndExit">
          <Save :size="16" />保存并退出
        </button>
      </template>
    </Dialog>
  </div>
</template>
