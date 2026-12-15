/** Stable, serializable contracts shared across the four teaching views.
 * Parameter values use the declared engineering units. No display labels, renderer
 * indices or filesystem locations participate in object references.
 */
export type Family = 'dc' | 'im' | 'sm' | 'tx'
export type SectionKind = 'dc' | 'im' | 'sm' | 'round' | 'transformer'
export type ViewId = 'assembly' | 'field' | 'electrical' | 'lab'
export type Analysis = 'steady' | 'field' | 'scan'
export type Vec3 = [number, number, number]
export type Wire = [string, string]
export type Params = Record<string, number | string>
export interface Diagnostic {
  field: string
  message: string
  code?: string
  remedy?: string
}

export interface ParamSpec {
  key: string
  label: string
  unit: string
  group: 'operation' | 'model' | 'geometry' | 'material' | 'source' | 'mesh'
  min?: number
  max?: number
  step?: number
  integer?: boolean
  options?: { value: string; label: string; disabled?: string }[]
  /** All specified conditions must hold. This affects the editor, not the solver. */
  when?: Record<string, string | string[]>
  note?: string
  readonly?: boolean
}

export interface SlotSide {
  slot: number
  layer: number
  sign: 1 | -1
  coil: string
}
export interface Winding {
  id: string
  name: string
  partId: string
  regionId: string
  turns: number
  sign: 1 | -1
  terminals: string[]
  phase?: string
  side?: 'lv' | 'hv'
  limb?: string
  sides?: SlotSide[]
  verified: boolean
  note: string
}
export interface Part {
  id: string
  name: string
  parentId?: string
  group: string
  role: string
  rotating: boolean
  /** Coordinates use the declared frame: millimetres in Z_UP_MM or metres in Y_UP_M. */
  anchor: Vec3
  explode: Vec3
  order: number
  regions: string[]
  nodes: string[]
}
export interface Binding {
  id: string
  kind: 'solid' | 'contact' | 'effect' | 'coupled' | 'equivalent'
  parts: string[]
  regions: string[]
  elements: string[]
  quantities: string[]
  note: string
  when?: Record<string, string | string[]>
}
export interface Port {
  id: string
  name: string
  kind: 'ac' | 'dc' | 'mechanical'
  windingId?: string
  polarity: string
  direction: string
  side?: string
}
export interface Machine {
  schema: 1
  id: string
  revision: string
  template?: { id: string; revision: string }
  family: Family
  kind: SectionKind
  name: string
  shortName?: string
  topology: string
  variant: string
  source: string
  dimensional: boolean
  frame: 'Z_UP_MM' | 'Y_UP_M'
  evidence: { level: 'L0' | 'L1' | 'L2' | 'L3' | 'L4'; scope: string }[]
  distribution: 'builtin' | 'local' | 'unknown'
  assumptions: string[]
  limits: string[]
  ratings: Record<string, number>
  defaults: Params
  fields: ParamSpec[]
  parts: Part[]
  windings: Winding[]
  regions: string[]
  ports: Port[]
  elements: string[]
  quantities: string[]
  bindings: Binding[]
  experiments: string[]
}
export interface Input {
  params: Params
  windings: Winding[]
  wires: Wire[]
}
export interface Selection {
  kind: 'part' | 'region' | 'element' | 'quantity' | 'winding' | 'port'
  id: string
}
export interface Linked {
  parts: string[]
  regions: string[]
  elements: string[]
  quantities: string[]
  notes: string[]
}
export interface Snapshot {
  machineId: string
  machineRevision: string
  caseName: string
  revision: number
  digest: string
  model: string
  analysis: Analysis
  input: Input
  definitionHash?: string
  boundary?: string
  scan?: { startDeg: number; endDeg: number; stepDeg: number; includeEnd: boolean }
}
export interface SteadyResult {
  values: Record<string, number>
  vectors: Record<string, [number, number]>
  notes: string[]
}
export interface Quantity {
  label: string
  unit: string
  direction: string
}
export type RunStatus = 'queued' | 'running' | 'cancelling' | 'cancelled' | 'success' | 'failed'
export interface Run<T = SteadyResult> {
  id: string
  snapshot: Snapshot
  status: RunStatus
  startedAt: string
  endedAt?: string
  result?: T
  error?: Diagnostic
  progress?: { stage: string; done?: number; total?: number }
}
