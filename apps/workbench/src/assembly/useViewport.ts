import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
  watchEffect,
  type Ref,
} from 'vue'
import { Vector2, Vector3 } from 'three'
import type { Input, Machine } from '../domain/types'
import { defaultGeometry } from '../field/geometry'
import { buildAssembly, type Assembly } from './model'
import { createRenderer } from './renderer'
import { defaultView, projection, type View } from './projection'

interface Props {
  machine: Machine
  input: Input
  fallback: boolean
  state: Record<string, unknown>
}
export function useViewport(
  props: Props,
  active: Ref<string[]>,
  select: (id?: string) => void,
  report: (mode: 'webgl' | 'ortho') => void,
) {
  const viewport = ref<HTMLElement>(),
    canvas = ref<HTMLCanvasElement>()
  const view = ref<View>(defaultView(props.machine.kind))
  const mode = ref<'webgl' | 'ortho'>('webgl'),
    epoch = ref(0)
  const error = ref(''),
    warning = ref(''),
    steps = ref(1)
  const label = ref<{ x: number; y: number; dx: number; dy: number }>()
  const axes = ref<{ x: number; y: number; name: string; color: string }[]>([])
  const ready = ref(false)
  const traces = ref(new Map<string, string>())
  const manifest = shallowRef(props.machine.parts)
  const key = computed(() => props.machine.id + '@' + props.machine.revision)
  let model: Assembly | undefined, scene: ReturnType<typeof projection> | undefined
  let renderer: ReturnType<typeof createRenderer> | undefined
  let observer: ResizeObserver,
    frame = 0,
    releaseTimer = 0,
    mounted = false
  const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

  watch(
    [key, () => props.state],
    () => {
      const state = props.state
      const initial = defaultView(props.machine.kind)
      if (state.machine === key.value && state.view) Object.assign(initial, state.view)
      state.machine = key.value
      view.value = initial
      state.view = view.value
    },
    { immediate: true },
  )

  function reset() {
    Object.assign(view.value, defaultView(props.machine.kind), { explode: 0, reveal: false })
  }
  function fit() {
    Object.assign(view.value, { zoom: 1, panX: 0, panY: 0, focus: false })
  }
  function zoom(factor: number) {
    view.value.zoom = clamp(view.value.zoom * factor, 0.25, 7)
  }
  function rotate(dx: number, dy: number) {
    view.value.yaw = (view.value.yaw + dx) % 360
    view.value.pitch = clamp(view.value.pitch + dy, -89.8, 89.8)
  }
  function step(delta: number) {
    const n = steps.value * view.value.explode
    view.value.explode = clamp((delta > 0 ? Math.floor(n) + 1 : Math.ceil(n) - 1) / steps.value, 0, 1)
  }
  function keyboard(e: KeyboardEvent) {
    if (e.altKey || e.metaKey || e.ctrlKey) return
    if (e.shiftKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault()
      view.value.panX += (Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')) * 24
      view.value.panY += (Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')) * 24
      return
    }
    const keys: Record<string, () => void> = {
      ArrowLeft: () => rotate(7, 0),
      ArrowRight: () => rotate(-7, 0),
      ArrowUp: () => rotate(0, 7),
      ArrowDown: () => rotate(0, -7),
      '+': () => zoom(1.2),
      '=': () => zoom(1.2),
      '-': () => zoom(1 / 1.2),
      Home: reset,
      Escape: () => select(),
      '[': () => step(-1),
      ']': () => step(1),
    }
    if (keys[e.key]) {
      e.preventDefault()
      keys[e.key]()
    }
  }
  let drag: { x: number; y: number; dx: number; dy: number; pointer: number; pan: boolean } | undefined
  function down(e: PointerEvent) {
    if (!canvas.value || drag || e.button === 2) return
    canvas.value.setPointerCapture(e.pointerId)
    drag = {
      x: e.clientX,
      y: e.clientY,
      dx: 0,
      dy: 0,
      pointer: e.pointerId,
      pan: e.shiftKey || e.button === 1,
    }
  }
  function move(e: PointerEvent) {
    if (!drag || drag.pointer !== e.pointerId) return
    const x = e.clientX - drag.x,
      y = e.clientY - drag.y
    drag.dx += Math.abs(x)
    drag.dy += Math.abs(y)
    drag.x = e.clientX
    drag.y = e.clientY
    if (drag.dx + drag.dy <= 3) return
    if (drag.pan) {
      view.value.panX += x
      view.value.panY += y
    } else rotate(-x * 0.38, y * 0.38)
  }
  function up(e: PointerEvent) {
    if (!drag || drag.pointer !== e.pointerId || !canvas.value) return
    if (e.type === 'pointerup' && drag.dx + drag.dy <= 3 && !drag.pan) {
      const rect = canvas.value.getBoundingClientRect()
      const pos = new Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        1 - ((e.clientY - rect.top) / rect.height) * 2,
      )
      select(scene?.pick(pos)?.id)
    }
    drag = undefined
  }

  function render() {
    frame = 0
    if (!viewport.value || !scene || !model || !renderer || !canvas.value) return
    const w = viewport.value.clientWidth,
      h = viewport.value.clientHeight
    if (!w || !h) return
    try {
      model.orient(Number(props.input.params.angleDeg ?? 0))
      scene.update(view.value, w, h, active.value)
      renderer.render(model, scene, w, h)
      const point = active.value.length && scene.anchor(active.value[0])
      label.value = undefined
      if (point) {
        const x = (w * (1 + point.x)) / 2,
          y = (h * (1 - point.y)) / 2
        label.value = { x, y, dx: x > w * 0.6 ? -58 : 58, dy: y < h * 0.32 ? 51 : -51 }
      }
      axes.value = ['X', 'Y', 'Z'].map((name, i) => {
        const axis = new Vector3().setComponent(i, 1).transformDirection(scene!.camera.matrixWorldInverse)
        return { name, x: axis.x * 26, y: -axis.y * 26, color: ['#b93b36', '#177554', '#165bc1'][i] }
      })
      ready.value = true
    } catch (err) {
      if (renderer.mode === 'webgl') fallback()
      else error.value = String(err)
    }
  }
  function invalidate() {
    if (mounted && !frame) frame = requestAnimationFrame(render)
  }

  function rebuild() {
    if (!mounted) return
    clearTimeout(releaseTimer)
    const replaced = model
    try {
      const fresh = buildAssembly({ ...props.machine, windings: props.input.windings }, props.input.params)
      model = fresh
      manifest.value = fresh.parts
      traces.value = fresh.traces
      scene = projection(fresh, props.machine)
      steps.value = fresh.steps
      error.value = ''
      invalidate()
    } catch (err) {
      model = undefined
      manifest.value = props.machine.parts
      scene = undefined
      traces.value = new Map()
      label.value = undefined
      ready.value = false
      error.value = err instanceof Error ? err.message : String(err)
    } finally {
      replaced?.dispose()
    }
  }

  async function openCanvas(force: boolean) {
    renderer?.dispose()
    renderer = undefined
    ready.value = false
    const id = ++epoch.value
    await nextTick()
    if (!mounted || !canvas.value || id !== epoch.value) return
    try {
      renderer = createRenderer(canvas.value, force)
      mode.value = renderer.mode
      report(renderer.mode)
      invalidate()
    } catch (err) {
      if (!force) fallback()
      else error.value = String(err)
    }
  }
  function fallback() {
    warning.value = '三维加速不可用，已切换到软件正投影。'
    void openCanvas(true)
  }

  watch(
    () => props.fallback,
    (force) => {
      warning.value = ''
      void openCanvas(force)
    },
  )
  watch([key, () => props.machine.parts], rebuild)
  watch(() => props.input.params.angleDeg, invalidate)
  watch(
    () =>
      JSON.stringify([
        Object.keys(defaultGeometry(props.machine.kind)).map((k) => props.input.params[k]),
        props.input.windings.map((w) => [w.partId, w.verified, w.sides]),
      ]),
    () => {
      clearTimeout(releaseTimer)
      releaseTimer = window.setTimeout(rebuild, 55)
    },
  )
  watch(view, invalidate, { deep: true })
  watchEffect(() => {
    active.value
    invalidate()
  })
  onMounted(() => {
    mounted = true
    observer = new ResizeObserver(invalidate)
    observer.observe(viewport.value!)
    rebuild()
    void openCanvas(props.fallback)
  })
  onBeforeUnmount(() => {
    mounted = false
    observer.disconnect()
    clearTimeout(releaseTimer)
    cancelAnimationFrame(frame)
    renderer?.dispose()
    model?.dispose()
  })
  return {
    view,
    mode,
    canvas,
    viewport,
    epoch,
    ready,
    error,
    warning,
    steps,
    label,
    axes,
    traces,
    manifest,
    reset,
    fit,
    zoom,
    rotate,
    step,
    keyboard,
    down,
    move,
    up,
    fallback,
  }
}
