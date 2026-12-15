import { createApp, h, reactive, ref } from 'vue'
import '../src/style.css'
import { builtins, initialInput } from '../src/domain/catalog'
import { resolveSelection } from '../src/domain/links'
import AssemblyView from '../src/assembly/AssemblyView.vue'
import type { SectionKind, Selection } from '../src/domain/types'

const query = new URLSearchParams(location.search)
const kind = (query.get('kind') ?? 'sm') as SectionKind
const machine = builtins().find((m) => m.kind === kind)!
const input = initialInput(machine)
const fallback = ref(query.has('ortho'))
const visible = ref(true)
const selection = ref<Selection>()
const state = reactive({})
createApp({
  setup: () => () =>
    visible.value
      ? h(AssemblyView, {
          machine,
          input,
          selection: selection.value,
          linked: resolveSelection(machine, input.params, selection.value),
          state,
          dirty: false,
          readonly: false,
          digits: 3,
          issues: [],
          fallback: fallback.value,
          onSelect: (s: Selection | undefined) => {
            selection.value = s
          },
          onNavigate: () => {
            visible.value = false
          },
        })
      : h(
          'button',
          {
            onClick: () => {
              visible.value = true
            },
          },
          '返回三维视图',
        ),
}).mount('#app')
document.querySelector('#mode')!.addEventListener('click', () => {
  fallback.value = !fallback.value
})
