import { acceptPack, packMachine, preflight } from '../domain/catalog'
import { digest, machineKey } from '../domain/identity'
import type { Machine } from '../domain/types'
import type { Workspace } from '../domain/workspace'
const prefix = 'easymotorlab.devices.v1.'
type LibraryStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
function matches(machine: Machine, stored: string) {
  const reading = preflight(stored, [])
  return !reading.errors.length && !!reading.machine && digest(machine) === digest(reading.machine)
}
export function storedImport(machine: Machine, storage?: LibraryStorage) {
  try {
    const stored = (storage ?? localStorage).getItem(prefix + machineKey(machine))
    return !!stored && matches(machine, stored)
  } catch {
    return false
  }
}
export function forgetImport(machine: Machine, storage?: LibraryStorage) {
  if (!storedImport(machine, storage)) throw new Error('本机设备已变化。为保护原有修订，未移除任何设备。')
  try {
    ;(storage ?? localStorage).removeItem(prefix + machineKey(machine))
  } catch {
    throw new Error('本机设备库不可写，请检查空间与权限后重试。')
  }
}
export function storeImport(machine: Machine, storage?: LibraryStorage) {
  const key = prefix + machineKey(machine)
  let stored
  try {
    stored = (storage ?? localStorage).getItem(key)
  } catch {
    return false
  }
  if (stored !== null) {
    if (!matches(machine, stored))
      throw new Error('本机设备库的 ' + machineKey(machine) + ' 存在内容冲突。请使用新的标识或修订。')
    return true
  }
  try {
    ;(storage ?? localStorage).setItem(key, packMachine(machine))
    return true
  } catch {
    return false
  }
}
export function libraryImports(w: Workspace) {
  const notices: string[] = []
  try {
    for (const key of Object.keys(localStorage).filter((key) => key.startsWith(prefix))) {
      const source = localStorage.getItem(key)
      if (!source) continue
      try {
        w.library = acceptPack(preflight(source, w.library), w.library)
      } catch {
        notices.push('本地设备 ' + key.slice(prefix.length) + ' 未通过预检。请重新导入原始设备包。')
      }
    }
  } catch {
    notices.push('设备库不可读。内置设备仍可使用，请另存本地项目。')
  }
  return notices
}
