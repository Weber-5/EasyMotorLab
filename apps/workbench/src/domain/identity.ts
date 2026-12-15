import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import type { Machine } from './types'

/** JSON objects are unordered. Sequence order (slots, terminals, sample points)
 * remains meaningful and is never sorted implicitly. */
export function canonical(data: unknown): string {
  return JSON.stringify(data, (_key, value) => {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('非有限数不能进入输入摘要')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    if (ArrayBuffer.isView(value)) throw new Error('请对场量缓冲区直接计算校验值')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, value[key]]),
    )
  })
}
export const digestBytes = (bytes: Uint8Array) => bytesToHex(sha256(bytes))
export const digest = (value: unknown) => digestBytes(new TextEncoder().encode(canonical(value)))
export const machineKey = (item: Pick<Machine, 'id' | 'revision'>) => item.id + '@' + item.revision
export function lookup(library: readonly Machine[], key: string) {
  const matches = library.filter((m) => machineKey(m) === key)
  if (matches.length > 1) throw new Error('设备标识与修订冲突，保留原设备并核对导入清单。')
  return matches[0] as Machine | undefined
}
