import type { FieldResult } from './compute'
import type { Section, Patch, Material } from './section'
import { locate, type Sample } from './sampling'
import type { Params, SectionKind } from '../domain/types'

const rad = Math.PI / 180
export const scaleColors = [
  '#182450',
  '#1957a7',
  '#00a6ca',
  '#20c493',
  '#c3df62',
  '#ffdf70',
  '#f68b39',
  '#c44221',
]
export const fills: Record<Material, string> = {
  air: '#f8fcff',
  gap: '#5bdfce',
  shaft: '#7994b1',
  steel: '#b4cee5',
  copper: '#f8b45c',
  insulator: '#90d5c8',
}

export function screen(width: number, height: number, domainWidth: number, domainHeight: number) {
  const k = Math.max(0.001, Math.min((width - 112) / domainWidth, (height - 86) / domainHeight))
  const cx = Math.min(width / 2, width - 82 - (domainWidth * k) / 2),
    cy = height / 2
  return {
    k,
    cx,
    cy,
    width,
    height,
    px: (mm: number) => cx + mm * k,
    py: (mm: number) => cy - mm * k,
    mmX: (x: number) => (x - cx) / k,
    mmY: (y: number) => (cy - y) / k,
  }
}
type Screen = ReturnType<typeof screen>
type Ctx = CanvasRenderingContext2D
export interface Layers {
  cloud: boolean
  mesh: boolean
  flux: boolean
  arrows: boolean
  marks: boolean
  cap: number
}

export function range(f: FieldResult, cap: number) {
  let max = 0,
    clipped = 0
  for (let i = 0; i < f.tags.length; i++) {
    const bx = f.b[2 * i],
      by = f.b[2 * i + 1],
      m = Math.sqrt(bx * bx + by * by)
    if (m > max) max = m
    if (m <= cap) continue
    const a = f.tri[3 * i] * 2,
      b = f.tri[3 * i + 1] * 2,
      c = f.tri[3 * i + 2] * 2
    const x = f.xy[a],
      y = f.xy[a + 1]
    clipped += ((f.xy[b] - x) * (f.xy[c + 1] - y) - (f.xy[c] - x) * (f.xy[b + 1] - y)) / 2
  }
  return { max, fraction: clipped / f.areas.reduce((a, b) => a + b, 0) }
}

/** March through only the levels crossing each P1 triangle. Half-open edge
 * ownership prevents duplicated vertices on level sets through a node. */
export function contours(
  f: FieldResult,
  count: number,
  line: (x0: number, y0: number, x1: number, y1: number) => void,
) {
  let min = Infinity,
    max = -Infinity
  for (const a of f.az) {
    if (a > max) max = a
    if (a < min) min = a
  }
  if (!(max > min)) return
  const step = (max - min) / (count + 1)
  for (let e = 0; e < f.tri.length; e += 3) {
    const a = f.az[f.tri[e]],
      b = f.az[f.tri[e + 1]],
      c = f.az[f.tri[e + 2]]
    const first = Math.max(1, Math.floor((Math.min(a, b, c) - min) / step) + 1)
    const last = Math.min(count, Math.floor((Math.max(a, b, c) - min) / step))
    for (let level = first; level <= last; level++) {
      const z = min + step * level
      let x0 = NaN,
        y0 = 0
      for (let j = 0; j < 3; j++) {
        const i = f.tri[e + j],
          k = f.tri[e + ((j + 1) % 3)]
        if (f.az[i] < z === f.az[k] < z) continue
        const t = (z - f.az[i]) / (f.az[k] - f.az[i])
        const x = f.xy[2 * i] + t * (f.xy[2 * k] - f.xy[2 * i])
        const y = f.xy[2 * i + 1] + t * (f.xy[2 * k + 1] - f.xy[2 * i + 1])
        if (Number.isNaN(x0)) {
          x0 = x
          y0 = y
        } else line(x0, y0, x, y)
      }
    }
  }
}

const palette = (() => {
  const bytes = new Uint8Array(1024)
  for (let i = 0; i < 256; i++) {
    const p = (i / 255) * (scaleColors.length - 1),
      j = Math.min(Math.floor(p), scaleColors.length - 2)
    for (let k = 0; k < 3; k++) {
      const channel = (n: number) => parseInt(scaleColors[n].slice(1 + k * 2, 3 + k * 2), 16)
      bytes[i * 4 + k] = Math.round(channel(j) + (channel(j + 1) - channel(j)) * (p - j))
    }
    bytes[i * 4 + 3] = 255
  }
  return new Uint32Array(bytes.buffer)
})()

// Rasterize scan lines directly. Per-triangle antialiased Canvas fills leave
// false hairline cracks between adjacent faces at high mesh refinements.
function cloud(ctx: Ctx, f: FieldResult, s: Screen, cap: number, dpr: number) {
  const w = ctx.canvas.width,
    h = ctx.canvas.height,
    image = ctx.createImageData(w, h)
  const pixels = new Uint32Array(image.data.buffer)
  const x = new Float64Array(f.az.length),
    y = new Float64Array(x.length)
  for (let i = 0; i < x.length; i++) {
    x[i] = s.px(f.xy[2 * i] * 1000) * dpr - 0.5
    y[i] = s.py(f.xy[2 * i + 1] * 1000) * dpr - 0.5
  }
  for (let e = 0; e < f.tags.length; e++) {
    let a = f.tri[3 * e],
      b = f.tri[3 * e + 1],
      c = f.tri[3 * e + 2]
    if (y[a] > y[b]) {
      const t = a
      a = b
      b = t
    }
    if (y[b] > y[c]) {
      const t = b
      b = c
      c = t
    }
    if (y[a] > y[b]) {
      const t = a
      a = b
      b = t
    }
    const bx = f.b[2 * e],
      by = f.b[2 * e + 1]
    const color = palette[Math.min(255, Math.round((255 * Math.sqrt(bx * bx + by * by)) / cap))]
    const end = Math.min(h, Math.ceil(y[c]))
    for (let row = Math.max(0, Math.ceil(y[a])); row < end; row++) {
      const u = x[a] + ((x[c] - x[a]) * (row - y[a])) / (y[c] - y[a])
      const v =
        row < y[b]
          ? x[a] + ((x[b] - x[a]) * (row - y[a])) / (y[b] - y[a])
          : x[b] + ((x[c] - x[b]) * (row - y[b])) / (y[c] - y[b])
      const start = Math.max(0, Math.ceil(Math.min(u, v))),
        stop = Math.min(w, Math.ceil(Math.max(u, v)))
      if (stop > start) pixels.fill(color, row * w + start, row * w + stop)
    }
  }
  ctx.putImageData(image, 0, 0)
}

function outline(ctx: Ctx, section: Section, p: Patch, s: Screen) {
  ctx.beginPath()
  if (section.polar) {
    ctx.arc(s.cx, s.cy, p.y1 * s.k, -p.x1 * rad, -p.x0 * rad)
    if (p.x1 - p.x0 === 360) {
      ctx.closePath()
      if (p.y0 > 0) {
        ctx.moveTo(s.cx + p.y0 * s.k, s.cy)
        ctx.arc(s.cx, s.cy, p.y0 * s.k, 0, -2 * Math.PI, true)
      }
      return
    }
    if (p.y0 > 0) ctx.arc(s.cx, s.cy, p.y0 * s.k, -p.x0 * rad, -p.x1 * rad, true)
    else ctx.lineTo(s.cx, s.cy)
    ctx.closePath()
  } else ctx.rect(s.px(p.x0), s.py(p.y1), (p.x1 - p.x0) * s.k, (p.y1 - p.y0) * s.k)
}

function mesh(ctx: Ctx, f: FieldResult, s: Screen) {
  ctx.strokeStyle = 'rgba(19,38,66,.42)'
  ctx.lineWidth = 0.45
  for (let i = 0; i < f.tri.length; i += 3) {
    if (i % 6000 === 0) ctx.beginPath()
    for (let j = 0; j < 3; j++) {
      const n = f.tri[i + j],
        x = s.px(f.xy[2 * n] * 1000),
        y = s.py(f.xy[2 * n + 1] * 1000)
      if (!j) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.closePath()
    if (i % 6000 === 5997 || i + 3 === f.tri.length) ctx.stroke()
  }
}

function arrows(ctx: Ctx, s: Screen, f: FieldResult, dark: boolean) {
  ctx.beginPath()
  for (let x = 18; x < s.width; x += 29)
    for (let y = 18; y < s.height; y += 29) {
      const r = locate(f, s.mmX(x), s.mmY(y))
      if (!r) continue
      const mag = Math.hypot(r.bx, r.by)
      if (mag < 1e-12) continue
      const u = r.bx / mag,
        v = -r.by / mag
      ctx.moveTo(x - 6 * u, y - 6 * v)
      ctx.lineTo(x + 6 * u, y + 6 * v)
      ctx.lineTo(x + u - 2.5 * v, y + v + 2.5 * u)
      ctx.moveTo(x + 6 * u, y + 6 * v)
      ctx.lineTo(x + u + 2.5 * v, y + v - 2.5 * u)
    }
  ctx.strokeStyle = dark ? '#fff' : '#0c3d6b'
  ctx.lineWidth = 1.3
  ctx.stroke()
}

function annotate(
  ctx: Ctx,
  s: Screen,
  section: Section,
  params: Params,
  kind: SectionKind,
  dark: boolean,
  phases: ReadonlyMap<number, string | undefined>,
) {
  const p = params as Record<string, number>
  const label = (text: string, x: number, y: number, accent = false) => {
    const w = ctx.measureText(text).width
    ctx.fillStyle = accent ? '#102d52' : 'rgba(249,252,255,.94)'
    ctx.beginPath()
    ctx.roundRect(x - w / 2 - 3, y - 7, w + 6, 14, 3)
    ctx.fill()
    ctx.fillStyle = accent ? '#fff' : '#183a61'
    ctx.fillText(text, x, y + 0.5)
  }
  ctx.font = 'bold 11px "Segoe UI","Microsoft YaHei",sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  if (section.polar) {
    if (kind === 'sm' || kind === 'round') {
      for (const [axis, offset] of [
        ['d', 0],
        ['q', 180 / p.poles],
      ] as const) {
        const a = (p.angleDeg + offset) * rad
        const x = Math.cos(a) * s.k * p.rotorR,
          y = -Math.sin(a) * s.k * p.rotorR
        ctx.beginPath()
        ctx.moveTo(s.cx, s.cy)
        ctx.lineTo(s.cx + x, s.cy + y)
        ctx.setLineDash([5, 3])
        ctx.strokeStyle = dark ? '#fff' : '#274764'
        ctx.lineWidth = 1.1
        ctx.stroke()
        ctx.setLineDash([])
        label(axis, s.cx + 0.8 * x, s.cy + 0.8 * y, true)
      }
    }
    if (kind !== 'im' && p.sourceField !== 0) {
      // A positive radial flux leaves a rotor N pole and enters a stator S pole.
      const positive =
        (section.zones.find((z) => z.winding?.endsWith('.field') && z.direction !== undefined)?.amp ?? 0) <
          0 !==
        (kind === 'dc')
      for (let j = 0; j < p.poles; j++) {
        const a = ((kind === 'dc' ? 0 : p.angleDeg) + (360 * j) / p.poles) * rad
        const r = (kind === 'dc' ? (p.stemR + p.yokeR) / 2 : p.rotorR * 0.57) * s.k
        label((j % 2 === 0) === positive ? 'N' : 'S', s.cx + r * Math.cos(a), s.cy - r * Math.sin(a))
      }
    }
    const stride = Math.max(
      1,
      Math.ceil((p.slots * (kind === 'dc' ? 19 : 22)) / (2 * Math.PI * s.k * p.outerR)),
    )
    ctx.font = '10px "Segoe UI",sans-serif'
    ctx.fillStyle = '#49617b'
    for (let j = 0; j < p.slots; j += stride) {
      const a = ((j * 360) / p.slots + (kind === 'dc' ? p.angleDeg : 0)) * rad
      ctx.fillText(
        String(j + 1) + (phases.get(j + 1) ?? ''),
        s.cx + (p.outerR * s.k + 10) * Math.cos(a),
        s.cy - (p.outerR * s.k + 10) * Math.sin(a),
      )
    }
  } else {
    label('中柱', s.cx, s.py(p.windowHeight * 0.28))
    label('回磁', s.px(p.centerWidth / 2 + p.windowWidth + p.returnWidth / 2), s.py(p.windowHeight * 0.28))
  }
  const seen = new Set<number>()
  for (const cell of section.patches) {
    const z = section.zones[cell.tag]
    if (!z.winding || seen.has(cell.tag)) continue
    seen.add(cell.tag)
    const x = (cell.x0 + cell.x1) / 2,
      y = (cell.y0 + cell.y1) / 2
    const px = section.polar ? s.px(y * Math.cos(x * rad)) : s.px(x)
    const py = section.polar ? s.py(y * Math.sin(x * rad)) : s.py(y)
    ctx.fillStyle = z.amp === 0 ? '#47617a' : '#542c0c'
    ctx.beginPath()
    ctx.arc(px, py, 4.1, 0, 2 * Math.PI)
    ctx.fill()
    ctx.strokeStyle = '#fff'
    ctx.fillStyle = '#fff'
    ctx.lineWidth = 1.1
    ctx.beginPath()
    if (z.amp > 0) {
      ctx.arc(px, py, 1.6, 0, 2 * Math.PI)
      ctx.fill()
    } else if (z.amp < 0) {
      ctx.moveTo(px - 2, py - 2)
      ctx.lineTo(px + 2, py + 2)
      ctx.moveTo(px + 2, py - 2)
      ctx.lineTo(px - 2, py + 2)
      ctx.stroke()
    } else {
      ctx.moveTo(px - 2, py)
      ctx.lineTo(px + 2, py)
      ctx.stroke()
    }
  }
  const size = section.polar ? 2 * p.outerR : p.centerWidth + 2 * (p.windowWidth + p.returnWidth)
  const y = s.py(-section.height / 2) + 27,
    x0 = s.px(-size / 2),
    x1 = s.px(size / 2)
  ctx.strokeStyle = '#617b99'
  ctx.lineWidth = 0.8
  ctx.beginPath()
  ctx.moveTo(x0, y - 5)
  ctx.lineTo(x0, y + 5)
  ctx.moveTo(x1, y - 5)
  ctx.lineTo(x1, y + 5)
  ctx.moveTo(x0, y)
  ctx.lineTo(x1, y)
  ctx.stroke()
  ctx.font = '11px "Segoe UI",sans-serif'
  label((section.polar ? 'Ø ' : '') + Number(size.toFixed(4)) + ' mm', s.cx, y)
}

export function draw(
  canvas: HTMLCanvasElement,
  section: Section,
  kind: SectionKind,
  params: Params,
  s: Screen,
  f: FieldResult | undefined,
  layers: Layers,
  selected: number[],
  samples: Sample[],
  phases: ReadonlyMap<number, string | undefined> = new Map(),
) {
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  canvas.width = Math.round(s.width * dpr)
  canvas.height = Math.round(s.height * dpr)
  const ctx = canvas.getContext('2d')!
  ctx.scale(dpr, dpr)
  const dark = !!f && layers.cloud && f.currents.some((v) => v !== 0)
  if (dark) cloud(ctx, f!, s, layers.cap, dpr)
  for (const patch of section.patches) {
    const z = section.zones[patch.tag]
    outline(ctx, section, patch, s)
    if (!dark) {
      ctx.fillStyle = f && layers.cloud ? '#dbe7f2' : fills[z.material]
      ctx.fill()
    }
    if (dark && z.material === 'air') continue
    ctx.strokeStyle = dark ? 'rgba(11,29,58,.45)' : '#627f9d'
    ctx.lineWidth = dark ? 0.55 : 0.7
    ctx.stroke()
  }
  if (f && layers.mesh) mesh(ctx, f, s)
  if (f && layers.flux) {
    ctx.beginPath()
    contours(f, 32, (x, y, u, v) => {
      ctx.moveTo(s.px(x * 1000), s.py(y * 1000))
      ctx.lineTo(s.px(u * 1000), s.py(v * 1000))
    })
    ctx.strokeStyle = dark ? 'rgba(255,255,255,.78)' : '#085da1'
    ctx.lineWidth = 0.9
    ctx.stroke()
  }
  if (f && layers.arrows) arrows(ctx, s, f, dark)
  for (const cell of section.patches)
    if (selected.includes(cell.tag)) {
      outline(ctx, section, cell, s)
      ctx.fillStyle = 'rgba(255,213,80,.35)'
      ctx.fill()
      ctx.lineWidth = 1.8
      ctx.strokeStyle = '#ec760e'
      ctx.stroke()
    }
  if (samples.length) {
    ctx.beginPath()
    for (const point of samples) ctx.lineTo(s.px(point.xMm), s.py(point.yMm))
    if (section.polar) ctx.closePath()
    ctx.strokeStyle = dark ? '#ffea7a' : '#c74900'
    ctx.lineWidth = 1.8
    ctx.setLineDash([5, 4])
    ctx.stroke()
    ctx.setLineDash([])
  }
  if (layers.marks) annotate(ctx, s, section, params, kind, dark, phases)
}
