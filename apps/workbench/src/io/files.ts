import { invoke, isTauri } from '@tauri-apps/api/core'
export type FileKind = 'table' | 'samples' | 'data' | 'machine' | 'field' | 'project'
export async function writeFile(kind: FileKind, name: string, content: string | Uint8Array) {
  const csv = kind === 'table' || kind === 'samples'
  const bytes =
    typeof content === 'string' ? new TextEncoder().encode((csv ? '\ufeff' : '') + content) : content
  if (isTauri()) return invoke<boolean>('save_document', bytes, { headers: { 'x-eml-kind': kind } })
  // The browser adapter is for classroom previews and end-to-end tests.
  const blob = new Blob([new Uint8Array(bytes)], {
    type: csv
      ? 'text/csv;charset=utf-8'
      : kind === 'project'
        ? 'application/octet-stream'
        : 'application/json',
  })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.download = name
  link.href = url
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
  return true
}
export function storageNotice(error: unknown) {
  if (typeof error === 'string' && /^IO-\d+ /.test(error)) return error
  if (error instanceof Error && !/([a-z]:[\\/]|@|Users[\\/])/i.test(error.message))
    return error.message.slice(0, 360)
  if (error && typeof error === 'object' && 'message' in error && 'field' in error)
    return String(error.message).slice(0, 360)
  return '操作失败，请检查权限和本地存储空间后重试。'
}
