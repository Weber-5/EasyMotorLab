import type { Diagnostic, Family, Input, SectionKind, SteadyResult } from '../domain/types'

interface Kernel extends WebAssembly.Exports {
  memory: WebAssembly.Memory
  reserve(len: number): number
  solve(): number
  size(): number
}

export async function instantiateSteady(wasmBytes: ArrayBuffer) {
  const { instance } = await WebAssembly.instantiate(wasmBytes)
  const kernel = instance.exports as Kernel
  const encoder = new TextEncoder()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  return (family: Family, kind: SectionKind, input: Input): SteadyResult => {
    const bytes = encoder.encode(
      JSON.stringify({
        ...input.params,
        family,
        kind,
        windings: input.windings,
      }),
    )
    const address = kernel.reserve(bytes.length)
    if (!address) throw { field: 'input', code: 'SIZE', message: '输入过大，请精简设备清单。' }
    new Uint8Array(kernel.memory.buffer, address, bytes.length).set(bytes)
    const response = kernel.solve()
    // A solve can grow WebAssembly memory, invalidating the previous view.
    const raw = decoder.decode(new Uint8Array(kernel.memory.buffer, response, kernel.size()))
    const result: ({ ok: true } & SteadyResult) | ({ ok: false } & Diagnostic) = JSON.parse(raw)
    if (!result.ok) throw result
    return { values: result.values, vectors: result.vectors, notes: result.notes }
  }
}
