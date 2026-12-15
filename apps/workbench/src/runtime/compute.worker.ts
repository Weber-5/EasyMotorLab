import type { Request, ResultEvent } from './jobs'
import { instantiateSteady } from './steady'
import { fieldTransfers, scanAngles, withAngle, type FieldResult } from '../field/compute'
import { solveField } from '../field/solver'
import steadyUrl from '../generated/em_web.wasm?url'

let steady: Awaited<ReturnType<typeof instantiateSteady>> | undefined

/** This worker is exclusive to a single active request. A cancellation
 * terminates this instance. Other workers retain their own WASM memories. */
self.onmessage = async ({ data }: MessageEvent<Request>) => {
  const { snapshot: s, id, family, kind } = data
  let seq = 0,
    angle: number | undefined
  const send = (event: ResultEvent) => self.postMessage({ id, event })
  const progress = (stage: string, done?: number, total?: number) =>
    send({ seq: ++seq, type: 'progress', stage, done, total })
  try {
    if (s.analysis === 'steady') {
      if (!steady) {
        progress('载入稳态求解器')
        const response = await fetch(steadyUrl)
        if (!response.ok) throw new Error('kernel')
        steady = await instantiateSteady(await response.arrayBuffer())
      }
      progress('求解工作点与复核功率')
      const result = steady(family, kind, s.input)
      send({ seq: ++seq, type: 'success', result })
      return
    }
    const angles: (number | undefined)[] = s.scan ? scanAngles(kind, s.input.params, s.scan) : [undefined]
    for (let i = 0; i < angles.length; i++) {
      angle = angles[i]
      const input = angle === undefined ? s.input : withAngle(s.input, angle)
      const frame: FieldResult = await solveField(kind, input, (stage) =>
        progress(
          stage + (angle === undefined ? '' : ' · ' + angle + '°'),
          s.scan ? i : undefined,
          s.scan ? angles.length : undefined,
        ),
      )
      self.postMessage({ id, frame, index: i }, { transfer: fieldTransfers(frame) })
      if (s.scan) progress('位置已求解', i + 1, angles.length)
    }
    send({ type: 'success', seq: ++seq, result: { frames: [], scan: s.scan } })
  } catch (reason) {
    const error =
      reason && typeof reason === 'object' && 'field' in reason && 'message' in reason
        ? (reason as { field: string; message: string; code?: string; remedy?: string })
        : {
            field: 'solver',
            message: '计算模块不可用。',
            code: 'DEPENDENCY',
            remedy: '检查安装文件，降低网格精度并重试。',
          }
    if (angle !== undefined) error.message = '机械角 ' + angle + '° · ' + error.message
    send({ seq: ++seq, type: 'failure', error })
  }
}
