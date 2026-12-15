import { polar } from './fabricator'
import { layout, type Shop } from './index'
import type { SectionKind } from '../domain/types'
import type { Geometry } from '../field/geometry'

function brushGear(shop: Shop, g: Geometry, dc: boolean) {
  const L = g.stack / 2,
    s = g.shaftR
  if (!dc) {
    shop.band('rotor.rings', 'carbon', s, s + 6, L + 24, L + 55)
    for (const z of [L + 31, L + 48]) shop.band('rotor.rings', 'brass', s + 6, s + 12, z - 5.5, z + 5.5)
  }
  const count = dc ? g.poles : 2
  for (let i = 0; i < count; i++) {
    const a = dc ? (i * 360) / count : 90,
      z = L + (dc ? 39 : 31 + i * 17)
    const id = 'supply.holder'
    shop.block('supply.brushes', 'carbon', polar(s + 18, a, z), [12, dc ? 6 : 8, dc ? 16 : 9], a, 0.45)
    shop.block(id, 'brass', polar(s + 29, a, z), [10, 12, dc ? 22 : 12], a, 0.6)
    shop.block(id, 'navy', polar((s + 40 + g.outerR) / 2, a, z), [g.outerR - s - 40, 8, dc ? 23 : 12], a, 1)
    for (let j = 0; j < 4; j++) shop.block(id, 'alloy', polar(s + 34.8 + j * 1.4, a, z), [0.8, 7, 8], a)
    shop.pipe(id, 'bronze', 1.5, [
      polar(s + 25, a, z + 5),
      polar(s + 32, a + 10, z + 8),
      polar(s + 46, a + 14, z),
      polar(g.outerR - 2, a, z),
    ])
  }
}

function terminalBox(shop: Shop, kind: SectionKind, R: number) {
  const id = 'frame.terminal'
  shop.block(id, 'navy', [0, R + 20, 0], [70, 24, 69], 0, 2)
  shop.block(id, 'blue', [0, R + 44, 0], [89, 34, 83], 0, 3)
  shop.block(id, 'rib', [0, R + 64, 0], [99, 7, 93], 0, 2)
  shop.block(id, 'navy', [0, R + 59.5, 0], [92, 2, 86], 0, 0.65)
  const n = kind === 'dc' ? 4 : kind === 'im' ? 6 : 8
  for (let k = 0; k < n; k++) {
    const x = ((k % (n / 2)) - (n / 2 - 1) / 2) * 19,
      y = R + 36 + Math.floor(k / (n / 2)) * 14
    shop.disc(id, 'brass', 6, 41.5, 48, x, y, 6)
    shop.disc(id, 'amber', 4.6, 48, 51, x, y, 16)
    shop.disc(id, 'carbon', 2.8, 51, 51.2, x, y, 16)
  }
  for (const x of [-40, 40])
    for (const z of [-37, 37]) shop.block(id, 'chrome', [x, R + 68.3, z], [6, 2.6, 6], 0, 0.7)
}

function endBell(shop: Shop, g: Geometry, side: number) {
  const R = g.outerR,
    s = g.shaftR
  const z = side * (g.stack / 2 + (side > 0 ? 69 : 43))
  const end = side > 0 ? 'front' : 'rear',
    cover = end + '.cover',
    bearing = end + '.bearing'
  shop.band(cover, 'steel', s + 18, R - 3, z - 5, z + 5)
  shop.band(cover, 'alloy', s + 18, s + 30, z - 11, z + 11)
  shop.band(cover, 'iron', s + 27, s + 28, z - 11.25, z + 11.25)
  shop.band(cover, 'alloy', R - 3, R + 14, z - 10, z + 10)
  shop.band(cover, 'chrome', R + 14, R + 15, z - 9, z + 9)
  shop.band(cover, 'iron', R + 6, R + 7, z - 10.2, z + 10.2)
  const w = R - s - 33
  for (let i = 0; i < 8; i++) {
    const a = 22.5 + 45 * i
    shop.block(cover, 'alloy', polar(s + 30 + w / 2, a, z + side * 7), [w, 5, 8], a, 1)
    const [x, y] = polar(R + 6, a, z)
    shop.band(cover, 'steel', 4, 11, z - 10, z + 10, 0, 360, x, y)
    shop.disc(cover, 'iron', 4, z - 11, z + 11, x, y, 12)
    shop.disc(cover, 'chrome', 5.7, z + side * 12 - 1.8, z + side * 12 + 1.8, x, y, 6)
    shop.disc(cover, 'iron', 2, z + side * 14 - 0.3, z + side * 14 + 0.3, x, y, 6)
  }
  shop.band(bearing, 'chrome', s, s + 4, z - 10, z + 10)
  shop.band(bearing, 'iron', s + 4, s + 14, z - 7, z + 7)
  shop.band(bearing, 'alloy', s + 14, s + 18, z - 10, z + 10)
  for (let i = 0; i < 16; i++) {
    const [x, y] = polar(s + 9, i * 22.5, z)
    shop.disc(bearing, 'chrome', 3.2, z - 8.5, z + 8.5, x, y, 12)
  }
}

export function hardware(target: Shop, kind: SectionKind, physical: Geometry) {
  const { g, drawing } = layout(kind, physical)
  const shop = drawing(target)
  const L = g.stack / 2,
    R = g.outerR,
    s = g.shaftR
  shop.disc('rotor.shaft', 'alloy', s, -L - 81, L + 121)
  shop.disc('rotor.shaft', 'steel', s * 0.8, L + 121, L + 122)
  shop.disc('rotor.shaft', 'black', s * 0.24, L + 122, L + 122.2)
  shop.block('rotor.shaft', 'iron', [0, s, L + 101], [s * 0.36, s * 0.25, 31], 0, 0.45)
  if (kind !== 'im') brushGear(shop, g, kind === 'dc')
  const id = 'frame.housing'
  shop.band(id, 'blue', R, R + 8, -L - 33, L + 59)
  for (let i = 0; i < 54; i++) {
    const a = (i * 360) / 54
    if (a > 68 && a < 112) continue
    shop.block(id, 'rib', polar(R + 14, a, 13), [13, 3.7, g.stack + 60], a, 0.65)
  }
  for (const z of [-L - 25, L + 51]) {
    shop.band(id, 'navy', R + 8, R + 18, z - 8, z + 8)
    shop.band(id, 'rib', R + 18, R + 19, z - 5, z + 5)
    shop.band(id, 'steel', R, R + 17, z - 8.2, z + 8.2)
  }
  for (const x of [-1, 1]) {
    shop.block('frame.feet', 'blue', [x * R * 0.69, -R, 5], [26, 68, g.stack + 40], x * 26, 1.5)
    shop.block('frame.feet', 'navy', [x * R * 0.8, -R - 31, 5], [60, 12, g.stack + 83], 0, 2)
    for (const z of [-L - 23, L + 33]) {
      shop.block('frame.feet', 'blue', [x * R * 0.78, -R - 18, z], [31, 17, 9], 0, 1.6)
      shop.disc('frame.feet', 'steel', 6, z - 6, z + 6, x * R * 0.78, -R - 18, 6)
    }
  }
  terminalBox(shop, kind, R)
  for (const side of [-1, 1]) endBell(shop, g, side)
  const fan = 'fan.impeller',
    guard = 'fan.guard'
  shop.band(fan, 'steel', s, s + 12, -L - 80, -L - 57)
  for (let i = 0; i < 10; i++) {
    const width = R - s - 17
    shop.block(fan, 'alloy', polar(s + 12 + width / 2, i * 36, -L - 68), [width, 6, 23], i * 36, 2.2, 32)
  }
  shop.band(guard, 'navy', R + 10, R + 15, -L - 89, -L - 53)
  shop.band(guard, 'rib', R + 15, R + 16, -L - 84, -L - 78)
  for (let r = s; r < R + 10; r += 11) shop.band(guard, 'blue', r, r + 4.5, -L - 90, -L - 86)
  for (let i = 0; i < 12; i++)
    shop.block(guard, 'blue', polar(R / 2 + 6, i * 30, -L - 88), [R + 12, 4, 4], i * 30)
}
