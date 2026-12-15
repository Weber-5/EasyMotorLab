import type { Input, Linked, Machine, Selection } from '../domain/types'
import type { Zone } from './section'

/** A phase winding shares the stator region with the other phases. Resolve
 * its parent object before falling back to region-level links. */
export function zonesFor(m: Machine, input: Input, zones: Zone[], s: Selection | undefined, links: Linked) {
  const selected =
    s?.kind === 'winding'
      ? s.id
      : s?.kind === 'part'
        ? input.windings.find((w) => w.partId === s.id)?.id
        : s?.kind === 'port'
          ? m.ports.find((p) => p.id === s.id)?.windingId
          : undefined
  const indices: number[] = []
  zones.forEach((z, i) => {
    if (selected ? z.winding === selected : links.regions.includes(z.id)) indices.push(i)
  })
  return indices
}
