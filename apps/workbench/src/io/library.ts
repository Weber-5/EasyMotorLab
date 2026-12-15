import { acceptPack, packMachine, preflight } from '../domain/catalog'
import { machineKey } from '../domain/identity'
import type { Machine } from '../domain/types'
import type { Workspace } from '../domain/workspace'
const prefix = 'easymotorlab.devices.v1.'
export function storeImport(machine: Machine) {
  try {
    localStorage.setItem(prefix + machineKey(machine), packMachine(machine))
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
