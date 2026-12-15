import { createApp, h, reactive, ref } from 'vue'
import '../src/style.css'
import { electricalDefaults } from '../src/electrical'
import ElectricalView from '../src/electrical/ElectricalView.vue'
import { defaultGeometry } from '../src/field/geometry'
import { defaultWindings } from '../src/assembly'
import { instantiateSteady } from '../src/runtime/steady'
import type { Machine, SectionKind, Selection } from '../src/domain/types'

const query = new URLSearchParams(location.search)
const kind = (query.get('kind') ?? 'sm') as SectionKind
const family = kind === 'round' ? 'sm' : kind === 'transformer' ? 'tx' : kind
const params = { ...defaultGeometry(kind), ...electricalDefaults(kind) }
for (const [key, value] of query) {
  if (key in params) params[key] = typeof params[key] === 'number' ? Number(value) : value
}
const input = { params, windings: defaultWindings(kind, params), wires: [] }
const bytes = await fetch(new URL('../src/generated/em_web.wasm', import.meta.url))
const solve = await instantiateSteady(await bytes.arrayBuffer())
const result = solve(family, kind, input)
const selection = ref<Selection>()
const state = reactive({})
createApp({
  setup: () => () =>
    h(ElectricalView, {
      machine: { kind, family } as Machine,
      input,
      issues: [],
      selection: selection.value,
      state,
      linked: {
        parts: [],
        regions: [],
        quantities: [],
        notes: [],
        elements: selection.value ? [selection.value.id] : [],
      },
      dirty: false,
      readonly: false,
      digits: 3,
      run: { status: 'success', result } as any,
      onSelect: (s: Selection | undefined) => {
        selection.value = s
      },
    }),
}).mount('#app')
