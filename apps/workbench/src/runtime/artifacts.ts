import steady from '../generated/em_web.wasm?url'
import field from '../generated/em_field.wasm?url'
import hashes from '../generated/kernels.json'
import type { Lane } from './jobs'

const artifacts = {
  steady: { url: steady, label: '稳态电气', sha256: hashes['em_web.wasm'] },
  field: { url: field, label: '二维静磁场', sha256: hashes['em_field.wasm'] },
}
export async function loadKernel(kind: Lane) {
  const asset = artifacts[kind]
  try {
    const response = await fetch(asset.url)
    if (!response.ok) throw new Error()
    const data = await response.arrayBuffer()
    const hash = await crypto.subtle.digest('SHA-256', data)
    const hex = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
    if (hex !== asset.sha256 || !WebAssembly.validate(data)) throw new Error()
    return data
  } catch {
    throw {
      code: 'DEP-' + kind.toUpperCase(),
      field: 'solver',
      message: asset.label + '内核缺失或版本不匹配。',
      remedy: '请在设置中重新检查，仍失败时请用完整安装包修复。历史记录不受影响。',
    }
  }
}
export async function verifyKernels() {
  const results = await Promise.allSettled([loadKernel('steady'), loadKernel('field')])
  return { steady: results[0].status === 'fulfilled', field: results[1].status === 'fulfilled' }
}
