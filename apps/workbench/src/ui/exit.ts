import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue'
import { isTauri } from '@tauri-apps/api/core'

export function useExitGuard(
  changed: Readonly<Ref<boolean>>,
  busy: Readonly<Ref<boolean>>,
  cleanup: () => void,
  report: (reason: unknown) => void,
) {
  const closing = ref(false)
  let unlisten: (() => void) | undefined
  let mounted = false
  let destroy: (() => Promise<void>) | undefined

  function requestClose() {
    if (!busy.value) closing.value = true
  }
  async function exit() {
    if (busy.value || !destroy) return
    try {
      cleanup()
      await destroy()
    } catch (e) {
      report(e)
    }
  }
  function protect(event: KeyboardEvent) {
    if (event.key === 'F5' || (event.ctrlKey && event.key.toLowerCase() === 'r')) {
      event.preventDefault()
    }
    if (event.ctrlKey && event.key.toLowerCase() === 'w') {
      event.preventDefault()
      if (changed.value) requestClose()
      else void exit()
    }
  }
  onMounted(async () => {
    if (!isTauri()) return
    mounted = true
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window')
      if (!mounted) return
      const host = getCurrentWindow()
      destroy = () => host.destroy()
      window.addEventListener('keydown', protect)
      unlisten = await host.onCloseRequested((event) => {
        if (busy.value || changed.value) {
          event.preventDefault()
          requestClose()
        } else cleanup()
      })
      if (!mounted) unlisten()
    } catch {
      report(new Error('未能启用关闭提醒。退出前请先保存项目。'))
    }
  })
  onBeforeUnmount(() => {
    mounted = false
    unlisten?.()
    window.removeEventListener('keydown', protect)
  })
  return { closing, exit }
}
