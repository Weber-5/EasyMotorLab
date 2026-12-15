import type { FieldResult } from '../field'
import { failure, Jobs, type Request, type ResultEvent } from './jobs'

/** At most one idle worker. Prefer it for the next request so that an unchanged
 * field operator can reuse its factorization even after an electrical solve. */
export function workPool() {
  let idle: Worker | undefined
  let retire: number | undefined
  const shutdown = () => {
    window.clearTimeout(retire)
    idle?.terminate()
    idle = undefined
  }
  function execute(job: Request, send: (event: ResultEvent) => void) {
    const worker = idle ?? new Worker(new URL('./compute.worker.ts', import.meta.url), { type: 'module' })
    idle = undefined
    window.clearTimeout(retire)
    const frames: FieldResult[] = []
    let done = false
    const clear = (recycle = false) => {
      if (done) return
      done = true
      worker.onmessage = worker.onerror = worker.onmessageerror = null
      if (recycle && !idle) {
        idle = worker
        retire = window.setTimeout(shutdown, 120_000)
      } else worker.terminate()
    }
    const fail = (reason: unknown) => {
      clear()
      send({ type: 'failure', seq: Number.MAX_SAFE_INTEGER, error: failure(reason) })
    }
    worker.onerror = worker.onmessageerror = () => fail(undefined)
    worker.onmessage = ({
      data,
    }: MessageEvent<{ id: string; event?: ResultEvent; frame?: FieldResult; index?: number }>) => {
      if (data.id !== job.id || done) return
      if (data.frame) {
        if (data.index === frames.length) frames.push(data.frame)
        return
      }
      const event = data.event
      if (!event) return
      if (event.type === 'success' && 'frames' in event.result) {
        if (!frames.length)
          return fail({ field: 'solver', message: '未收到完整的场数据。', code: 'INCOMPLETE' })
        event.result.frames = frames
      }
      if (event.type !== 'progress') clear(event.type === 'success')
      send(event)
    }
    try {
      worker.postMessage(job)
    } catch (e) {
      fail(e)
    }
    return () => clear()
  }
  const jobs = new Jobs(execute)
  return {
    jobs,
    dispose() {
      jobs.dispose()
      shutdown()
    },
  }
}
