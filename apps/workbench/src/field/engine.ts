/** Narrow ABI between the worker and the resident Rust factorization. */
export interface Grid {
  polar: boolean
  x: number[]
  y: number[]
  tags: number[]
  mu: number[]
  sideOnly: boolean
  angleDeg: number
  stackMm: number
}

interface Exports {
  memory: WebAssembly.Memory
  field_reserve: (n: number) => number
  field_run: () => number
  field_size: () => number
}
type Pair = [number, number]
interface Metadata {
  error?: string
  xy: Pair
  tri: Pair
  tags: Pair
  az: Pair
  b: Pair
  areas: number[]
  currents: number[]
  residual: number
  reused: boolean
}
const stages = [
  '生成三角网格',
  '装配刚度矩阵',
  '稀疏 LDLᵀ 分解',
  '复用分解 · 更新源项',
  '求解磁矢势',
  '复核残差与恢复磁密',
]
export async function makeEngine(bytes: BufferSource) {
  let report: (s: string) => void = () => {}
  const module = await WebAssembly.compile(bytes)
  const instance = await WebAssembly.instantiate(module, {
    env: { field_stage: (index: number) => report(stages[index]) },
  })
  const api = instance.exports as unknown as Exports
  return (grid: Grid, currents: number[], progress: (s: string) => void) => {
    report = progress
    const input = new TextEncoder().encode(JSON.stringify({ grid, currents }))
    const ptr = api.field_reserve(input.length)
    if (!ptr) throw new RangeError('网格超出内存预算，请先使用较低的网格级别。')
    new Uint8Array(api.memory.buffer, ptr, input.length).set(input)
    const result = api.field_run()
    const memory = api.memory.buffer
    const meta: Metadata = JSON.parse(
      new TextDecoder().decode(new Uint8Array(memory, result, api.field_size())),
    )
    if (meta.error) throw new Error(meta.error)
    // Never detach WASM memory. Each independent copy transfers to the UI once.
    const copy = ([offset, bytes]: Pair) => memory.slice(offset, offset + bytes)
    return {
      xy: new Float64Array(copy(meta.xy)),
      tri: new Uint32Array(copy(meta.tri)),
      tags: new Uint32Array(copy(meta.tags)),
      az: new Float64Array(copy(meta.az)),
      b: new Float64Array(copy(meta.b)),
      areas: meta.areas,
      currents: meta.currents,
      residual: meta.residual,
      reused: meta.reused,
    }
  }
}
export type Engine = Awaited<ReturnType<typeof makeEngine>>
export type FieldData = ReturnType<Engine>
