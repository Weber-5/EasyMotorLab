import type { Input, SectionKind } from '../domain/types'
import wasmURL from '../generated/em_field.wasm?url'
import { makeEngine, type Engine } from './engine'
import { runField, type FieldResult } from './compute'

let resident: Engine | undefined
export async function solveField(
  kind: SectionKind,
  input: Input,
  progress: (s: string) => void,
): Promise<FieldResult> {
  if (!resident) {
    progress('载入离线场求解器')
    try {
      const response = await fetch(wasmURL)
      if (!response.ok) throw new Error()
      resident = await makeEngine(await response.arrayBuffer())
    } catch {
      throw {
        field: 'solver',
        code: 'FIELD_DEPENDENCY',
        message: '离线场求解器加载失败。',
        remedy: '检查安装包中的求解模块。',
      }
    }
  }
  try {
    return runField(resident, kind, input, progress)
  } catch (e) {
    if (e instanceof WebAssembly.RuntimeError) resident = undefined
    if (typeof e === 'object' && e && 'field' in e) throw e
    throw {
      field: 'refinement',
      code: 'FIELD_NUMERIC',
      message: e instanceof Error ? e.message : '静磁计算失败。',
      remedy: '检查边界、材料和几何尺寸后重新计算。',
    }
  }
}
