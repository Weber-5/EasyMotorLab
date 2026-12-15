import { z } from 'zod'
import type { Machine } from './types'

export const id = z
  .string()
  .regex(/^[a-zA-Z0-9][A-Za-z0-9_.+-]{0,95}$/)
  .refine((value) => !['constructor', 'prototype', '__proto__'].includes(value), '保留的属性名')
const ids = z.array(id).max(1024)
const text = z.string().trim().min(1).max(1200)
const texts = z.array(text).max(64)
const direction = z.union([z.literal(-1), z.literal(1)])
const when = z.record(id, z.union([id, ids])).optional()
const vec = z.tuple([z.number(), z.number(), z.number()])
const field = z.strictObject({
  key: id,
  label: text,
  unit: z.string().max(30),
  group: z.enum(['operation', 'model', 'geometry', 'material', 'source', 'mesh']),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().positive().optional(),
  integer: z.boolean().optional(),
  options: z
    .array(z.strictObject({ value: id, label: text, disabled: text.optional() }))
    .min(1)
    .max(64)
    .optional(),
  when,
  note: text.optional(),
  readonly: z.boolean().optional(),
})
export const windingSchema = z.strictObject({
  id,
  name: text,
  partId: id,
  regionId: id,
  turns: z.number().int().positive().max(1000000),
  sign: direction,
  terminals: ids,
  phase: id.optional(),
  side: z.enum(['lv', 'hv']).optional(),
  limb: id.optional(),
  sides: z
    .array(
      z.strictObject({
        slot: z.number().int().positive(),
        layer: z.number().int().positive(),
        sign: direction,
        coil: id,
      }),
    )
    .max(1000)
    .optional(),
  verified: z.boolean(),
  note: text,
})
export const paramsSchema = z.record(id, z.union([z.number(), z.string().max(256)]))
export const wiresSchema = z.array(z.tuple([id, id])).max(512)
export const inputSchema = z.strictObject({
  params: paramsSchema,
  windings: z.array(windingSchema).max(128),
  wires: wiresSchema,
})
export const machineSchema: z.ZodType<Machine> = z.strictObject({
  schema: z.literal(1),
  id,
  revision: id,
  template: z.strictObject({ id, revision: id }).optional(),
  family: z.enum(['dc', 'im', 'sm', 'tx']),
  kind: z.enum(['dc', 'im', 'sm', 'round', 'transformer']),
  name: text,
  shortName: text.optional(),
  topology: id,
  variant: text,
  source: text,
  dimensional: z.boolean(),
  frame: z.enum(['Z_UP_MM', 'Y_UP_M']),
  distribution: z.enum(['builtin', 'local', 'unknown']),
  evidence: z.array(z.strictObject({ level: z.enum(['L0', 'L1', 'L2', 'L3', 'L4']), scope: text })).max(64),
  assumptions: texts,
  limits: texts,
  ratings: z.record(id, z.number().positive()),
  defaults: paramsSchema,
  fields: z.array(field).max(256),
  parts: z
    .array(
      z.strictObject({
        id,
        name: text,
        parentId: id.optional(),
        group: text,
        role: text,
        rotating: z.boolean(),
        anchor: vec,
        explode: vec,
        order: z.number().int().min(0).max(128),
        regions: ids,
        nodes: ids,
      }),
    )
    .max(256),
  windings: z.array(windingSchema).max(128),
  regions: ids,
  ports: z
    .array(
      z.strictObject({
        id,
        name: text,
        kind: z.enum(['dc', 'ac', 'mechanical']),
        windingId: id.optional(),
        polarity: text,
        direction: text,
        side: text.optional(),
      }),
    )
    .max(128),
  elements: ids,
  quantities: ids,
  bindings: z
    .array(
      z.strictObject({
        id,
        kind: z.enum(['solid', 'contact', 'effect', 'coupled', 'equivalent']),
        parts: ids,
        regions: ids,
        elements: ids,
        quantities: ids,
        note: text,
        when,
      }),
    )
    .max(512),
  experiments: ids,
})
export const packageSchema = z.strictObject({
  format: z.literal('EasyMotorLab.machine'),
  version: z.literal(1),
  key: z.string().max(193),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  machine: machineSchema,
})

/** Data imports never resolve URIs or execute content. Validate before use as
 * dictionary keys or in reactive state. Limit depth to protect traversal. */
export function parseDocument(text: string, limit = 4 * 1024 * 1024): unknown {
  if (text.length > limit) throw new Error('文件过大，请移除附带资源后重试。')
  let parsed: unknown
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw new Error('JSON 损坏，请检查格式与编码。')
  }
  function validate(node: unknown, depth: number) {
    if (depth > 48) throw new Error('嵌套层级过深。')
    if (typeof node === 'number' && !Number.isFinite(node)) throw new Error('不支持非有限数值。')
    if (!node || typeof node !== 'object') return
    for (const key of Object.keys(node)) {
      if (['__proto__', 'prototype', 'constructor'].includes(key)) throw new Error('禁止属性 ' + key)
      validate((node as Record<string, unknown>)[key], depth + 1)
    }
  }
  validate(parsed, 0)
  return parsed
}
