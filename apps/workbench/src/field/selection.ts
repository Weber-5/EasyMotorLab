import type { Input, Linked, Machine, Selection } from '../domain/types'
import type { Zone } from './section'

/** Resolve the two physical sides of each coil independently. The reference
 * direction follows the turns, the point/cross follows the actual source. */
export function slotKey(input: Input, zones: Zone[]) {
  const tags = new Map<string, number>()
  zones.forEach((zone, i) => {
    if (zone.winding && zone.slot && zone.direction)
      tags.set([zone.winding, zone.slot, zone.direction].join('/'), i)
  })
  return input.windings
    .flatMap((winding) =>
      (winding.sides ?? []).flatMap((side) => {
        const direction = side.sign * winding.sign
        const tag = tags.get([winding.id, side.slot, direction].join('/'))
        if (tag === undefined) return []
        const { amp } = zones[tag]
        return [{ ...side, tag, direction, phase: winding.phase, turns: winding.turns, amp }]
      }),
    )
    .sort((a, b) => a.slot - b.slot || a.layer - b.layer)
}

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
