import type { Machine } from '../domain/types'
import { inspect } from '../domain/catalog'
const verified = new WeakMap<Machine, boolean>()
export function shipped(m: Machine) {
  if (!verified.has(m)) verified.set(m, inspect(m).redistributable)
  return verified.get(m)!
}
export const shortName = (m: Machine) => (shipped(m) ? (m.shortName ?? m.name) : m.name)
const images = import.meta.glob<string>('../assembly/thumbnails/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
})
export const thumbnail = (m: Machine) => images['../assembly/thumbnails/' + m.kind + '.webp']
export const machineLabel = (m: Machine) => m.name + ' · ' + m.id + ' @ ' + m.revision
