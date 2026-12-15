import { z } from 'zod'
import type { Desk } from '../domain/workspace'
import type { LabRun } from '../runtime/jobs'
import { quantities } from '../electrical/quantities'

const nonnegative = z.number().int().nonnegative()
const labels = z.array(z.string().max(1200)).max(1024)
const flag = z.boolean()
const coordinate = z.number().min(-1e6).max(1e6)
const assembly = z
  .object({
    machine: z.string().max(193),
    view: z
      .object({
        yaw: coordinate,
        pitch: coordinate,
        panX: coordinate,
        panY: coordinate,
        offset: coordinate,
        zoom: z.number().positive().max(10),
        explode: z.number().min(0).max(1),
        cut: z.enum(['', 'x', 'y', 'z']),
        reverse: flag,
        focus: flag,
        reveal: flag,
        trace: z.string().max(256),
        hidden: labels,
        isolated: labels,
        collapsed: labels,
      })
      .partial(),
  })
  .partial()

const electrical = z
  .object({
    split: flag,
    page: z.enum(['diagram', 'wires', 'power', 'data']),
    series: z.enum(['phase', 'line']),
    unit: z.enum(['A', 'V', 'both']),
    layer: z.enum(['sequence', 'running']),
    chosen: z.string(),
    reference: z.string(),
    step: nonnegative.max(256),
    zoom: z.number().positive().max(128),
  })
  .partial()

const count = nonnegative.min(2).max(8192)
const path = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('circle'),
    component: z.enum(['Br', 'Bt']),
    count,
    clockwise: flag,
    closed: flag,
    radiusMm: coordinate.positive(),
    startDeg: z.number().min(-360).max(360),
  }),
  z.object({
    kind: z.literal('line'),
    component: z.enum(['Bx', 'By', 'Bt']),
    count,
    points: z
      .array(z.tuple([coordinate, coordinate]))
      .min(2)
      .max(32)
      .refine((points) =>
        points.every(([x, y], i) => !i || x !== points[i - 1][0] || y !== points[i - 1][1]),
      ),
  }),
])
const draftNumber = z.union([z.number(), z.literal('')])
const field = z
  .object({
    path,
    frame: nonnegative.max(179),
    point: nonnegative.max(8192),
    zone: z.number().int().min(-1),
    layers: z
      .object({ cloud: flag, mesh: flag, marks: flag, arrows: flag, flux: flag, cap: z.number().positive() })
      .partial(),
    scanning: flag,
    scaleLocked: flag,
    reference: z.enum(['fine', 'regular']),
    scan: z.object({ startDeg: draftNumber, endDeg: draftNumber, stepDeg: draftNumber, includeEnd: flag }),
    pinned: z.object({
      key: z.string(),
      values: z.array(z.number().nullable()).max(8193),
      triangles: nonnegative,
      path,
    }),
  })
  .partial()

function checkField(state: Record<string, unknown>, run: LabRun | undefined, polar: boolean) {
  const parsed = field.safeParse(state)
  if (!parsed.success) return false
  const v = parsed.data
  if (v.path && (v.path.kind === 'circle') !== polar) return false
  const frames = run?.result && 'frames' in run.result ? run.result.frames : undefined
  if (!frames) return !v.frame
  const f = frames[v.frame ?? 0]
  if (!f) return false
  const n = v.path
    ? v.path.count + Number(v.path.kind === 'circle' && v.path.closed)
    : f.polar
      ? f.axisX.length - 1
      : 201
  return (v.point ?? 0) < n
}

/** Preferences are not measurements. Quarantine bad display state locally
 * rather than making otherwise complete measurements unavailable. */
export function restoreViews(d: Desk) {
  let changed = false
  const reset = (view: keyof Desk['states']) => {
    d.states[view] = {}
    changed = true
  }
  const meta = quantities(d.machine.kind)
  const axis = z.string().refine((k) => Object.hasOwn(meta, k))
  const lab = z
    .object({
      x: axis,
      y: axis,
      details: flag,
      expandedTable: flag,
      note: z.string(),
      pane: z.enum(['wiring', 'settings', 'bench']),
    })
    .partial()
  if (!assembly.safeParse(d.states.assembly).success) reset('assembly')
  if (!lab.safeParse(d.states.lab).success) reset('lab')
  if (!electrical.safeParse(d.states.electrical).success) reset('electrical')
  const fields = d.runs.filter((r) => r.snapshot.analysis !== 'steady')
  const runs = new Map(fields.map((r) => [r.id, r]))
  const polar = d.machine.kind !== 'transformer'
  if (!checkField(d.states.field, fields.at(-1), polar)) reset('field')
  if (d.archivedPaths)
    for (const [id, state] of Object.entries(d.archivedPaths)) {
      if (!runs.has(id) || !checkField(state as Record<string, unknown>, runs.get(id), polar)) {
        delete d.archivedPaths[id]
        changed = true
      }
    }
  if (d.reviewId && !d.lab.records.some((row) => row.id === d.reviewId)) {
    delete d.reviewId
    changed = true
  }
  if (d.reviewRunId && (d.reviewId || !d.runs.some((r) => r.id === d.reviewRunId))) {
    delete d.reviewRunId
    changed = true
  }
  if (
    d.reviewField &&
    (!(d.reviewRunId || d.reviewId) || !checkField(d.reviewField, runs.get(d.reviewRunId ?? ''), polar))
  ) {
    delete d.reviewField
    changed = true
  }
  return changed
}
