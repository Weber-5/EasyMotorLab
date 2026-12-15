import type { Machine, Params, Part, Vec3 } from '../domain/types'
import { assemblyParts, geometryOf } from './index'

type CatalogPose = Pick<Machine, 'kind' | 'frame' | 'parts'> & Partial<Pick<Machine, 'defaults'>>

function localVector([x, y, z]: Vec3, frame: Machine['frame']): Vec3 {
  return frame === 'Y_UP_M' ? [x / 1000, z / 1000, -y / 1000] : [x, y, z]
}

/** Regenerate only parametric coordinates. A manually authored offset remains
 * in the package frame. Compare by part identity, never row order or label. */
export function partsForGeometry(machine: CatalogPose, params: Params, expected?: Part[]): Part[] {
  if (!machine.defaults) return machine.parts
  const next = geometryOf(machine.kind, params)
  if (Object.keys(next).every((key) => next[key] === machine.defaults![key])) return machine.parts
  const baseline = new Map(assemblyParts(machine.kind, machine.defaults).map((p) => [p.id, p]))
  const projection = new Map((expected ?? assemblyParts(machine.kind, next)).map((p) => [p.id, p]))
  return machine.parts.map((part) => {
    const old = baseline.get(part.id)
    const current = projection.get(part.id)
    if (!old || !current) return part
    function vector(key: 'anchor' | 'explode') {
      const initial = localVector(old![key], machine.frame)
      const manual = part[key].some((v, i) => Math.abs(v - initial[i]) > 1e-10)
      return manual ? part[key] : localVector(current![key], machine.frame)
    }
    return { ...part, anchor: vector('anchor'), explode: vector('explode') }
  })
}
