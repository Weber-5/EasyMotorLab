/** Browser-only fixture. The Node suite never creates a WebGL context. */
import { Vector2, WebGLRenderer } from 'three'
import { zlibSync } from 'fflate'
import type { SectionKind } from '../src/domain/types'
import { defaultGeometry } from '../src/field/geometry'
import { assemblyParts, defaultWindings } from '../src/assembly'
import { buildAssembly } from '../src/assembly/model'
import { projection, defaultView } from '../src/assembly/projection'
import { createRenderer } from '../src/assembly/renderer'
import { studioEnvironment, bakeStudio } from '../src/assembly/studio'
import { digestBytes } from '../src/domain/identity'

function bake() {
  const gl = document
    .createElement('canvas')
    .getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'high-performance' })
  if (!gl) throw new Error('WebGL 2 required for the bake')
  const gpu = gl.getParameter(
    gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER,
  )
  const renderer = new WebGLRenderer({
    canvas: gl.canvas as HTMLCanvasElement,
    context: gl,
    alpha: true,
    antialias: true,
  })
  const live = bakeStudio(renderer)
  const { width, height } = live
  const fp32 = new Float32Array(width * height * 4)
  renderer.setRenderTarget(live)
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, fp32)
  renderer.setRenderTarget(null)
  if (gl.getError() !== gl.NO_ERROR || !fp32.every(Number.isFinite) || !fp32.some((v) => v > 1))
    throw new Error('Invalid PMREM readback')
  // Half-float values were promoted to float during readback. Restore their original representation.
  const Half = (
    globalThis as unknown as { Float16Array: new (values: Float32Array) => { buffer: ArrayBuffer } }
  ).Float16Array
  const raw = new Uint8Array(new Half(fp32).buffer)
  const packed = zlibSync(raw, { level: 9 })
  let binary = ''
  for (let i = 0; i < packed.length; i += 8192)
    binary += String.fromCharCode(...packed.subarray(i, i + 8192))
  const chosen = studioEnvironment(renderer)
  const cached = 'isDataTexture' in chosen.texture
  chosen.dispose()
  live.dispose()
  renderer.dispose()
  renderer.forceContextLoss()
  return { gpu, width, height, cached, base64: btoa(binary), sha256: digestBytes(packed) }
}

function frame(kind: SectionKind) {
  const params = defaultGeometry(kind)
  const machine = {
    id: 'check.' + kind,
    revision: '1',
    kind,
    frame: 'Z_UP_MM' as const,
    parts: assemblyParts(kind, params),
    windings: defaultWindings(kind, params),
  }
  const model = buildAssembly(machine, params)
  const screen = projection(model, machine)
  const view = defaultView(kind)
  const canvas = document.createElement('canvas')
  const renderer = createRenderer(canvas, false)
  const gl = canvas.getContext('webgl2')!
  const paint = (selection: string[]) => {
    screen.update(view, 904, 572, selection)
    renderer.render(model, screen, 904, 572)
    if (canvas.width !== 904 || canvas.height !== 572)
      throw new Error('Expected a 904 x 572 canvas at 1x')
    const pixels = new Uint8Array(canvas.width * canvas.height * 4)
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    if (gl.getError() !== gl.NO_ERROR || !pixels.some((n) => n)) throw new Error('Invalid frame')
    return digestBytes(pixels)
  }
  try {
    const assembled = paint([])
    const hit = screen.pick(new Vector2(0.43 * 2 - 1, 1 - 0.46 * 2))
    if (!hit) throw new Error('Expected a visible part')
    const selected = paint([hit.id])
    const anchor = screen.anchor(hit.id)
    if (!anchor || selected === assembled) throw new Error('No visual response')
    return { assembled, selected, part: hit.id, anchor: anchor.toArray() }
  } finally {
    model.dispose()
    renderer.dispose()
  }
}
Object.assign(window, { bake, frame })
