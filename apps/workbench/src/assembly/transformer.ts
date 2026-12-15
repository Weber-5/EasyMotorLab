import { layout, type Shop } from './index'
import type { Geometry } from '../field/geometry'

export function transformer(target: Shop, physical: Geometry) {
  const { g, drawing } = layout('transformer', physical)
  const shop = drawing(target)
  const L = g.stack / 2,
    c = g.centerWidth / 2,
    h = g.windowHeight / 2,
    w = c + g.windowWidth
  const W = w + g.returnWidth,
    H = h + g.yokeHeight
  const ins = g.coreGap + g.lvWidth,
    high = ins + g.insulation
  if (high + g.hvWidth >= g.windowWidth || g.coilHeight >= g.windowHeight)
    throw new Error('winding.hv 超过铁芯窗口，需为线圈和风道保留间距')
  for (let i = 0; i < 14; i++) {
    const z = L * ((2 * i + 1) / 14 - 1)
    const metal = i % 2 ? 'steel' : 'iron'
    shop.block('core.center', metal, [0, 0, z], [2 * c, 2 * h, L / 7])
    for (const side of [-1, 1]) {
      shop.block('core.return', metal, [side * (w + g.returnWidth / 2), 0, z], [g.returnWidth, 2 * h, L / 7])
      shop.block('core.yoke', metal, [0, side * (h + g.yokeHeight / 2), z], [2 * W, g.yokeHeight, L / 7])
    }
  }
  const y = -g.coilHeight / 2
  // Keep the insulating lip within the free clearance at both ends.
  const lip = Math.min(2, (g.windowHeight - g.coilHeight) / 4)
  shop.turn('insulation.main', 'ivory', c + ins, L + ins, g.insulation, y - lip, g.coilHeight + 2 * lip)
  for (const side of [-1, 1]) {
    const low = side < 0,
      suffix = low ? 'lv' : 'hv',
      id = 'winding.' + suffix
    const gap = low ? g.coreGap : high,
      width = low ? g.lvWidth : g.hvWidth
    const count = low ? 14 : 25,
      pitch = g.coilHeight / count
    for (let i = 0; i < count; i++) {
      shop.turn(id, low ? 'amber' : 'copper', c + gap, L + gap, width, y + pitch * i, pitch * 0.9)
      shop.turn(
        id,
        low ? 'copper' : 'bronze',
        c + gap,
        L + gap,
        width * 0.99,
        y + pitch * (i + 0.9),
        pitch * 0.1,
      )
    }
    // Keep the LV leads inside the HV ends until they clear the cylindrical envelope.
    for (const t of [-1, 1]) {
      const x = 30 * side + t * 8,
        z = side * (L + gap + width / 2),
        x0 = t * 8
      shop.pipe('lead.' + suffix, low ? 'amber' : 'bronze', 1.5, [
        [x0, -y, z],
        [x0, -y + 4, z],
        [x0, -y + 6, side * (L + gap + width)],
        [x, H + 8, side * (L + gap + width + 3)],
        [x, H + 8, 0],
        [x, H + 14, 0],
      ])
      const terminal = 'terminal.' + suffix
      shop.block(terminal, 'navy', [x, H + 3, 0], [15, 6, 20], 0, 1)
      shop.block(terminal, 'ceramic', [x, H + 11, 0], [11, 11, 15], 0, 2)
      shop.block(terminal, 'brass', [x, H + 21, 0], [8, 10, 9], 0, 0.8)
      shop.disc(terminal, t < 0 ? 'iron' : 'alloy', 2.6, 4.5, 5.2, x, H + 21, 6)
    }
    const z = side * (L + 4)
    for (const end of [-1, 1]) {
      const cy = end * (h + g.yokeHeight * 0.57)
      shop.block('clamp', 'blue', [0, cy, z], [2 * W + 8, g.yokeHeight * 0.56, 8], 0, 1)
      shop.block('clamp', 'rib', [0, cy + end * g.yokeHeight * 0.22, z + side * 3], [2 * W + 8, 3, 6], 0, 0.7)
      for (const x of [-W + 7, W - 7]) shop.disc('clamp', 'chrome', 3.7, z - 6, z + 6, x, cy, 6)
    }
    shop.block('base', 'navy', [side * (W - 14), -H - 7, 0], [23, 14, g.stack + 35], 0, 1.7)
    shop.block('base', 'blue', [side * (W - 14), -H - 14, 0], [30, 4, g.stack + 55], 0, 0.8)
  }
  shop.block('base', 'blue', [0, -H - 5, 0], [2 * W - 36, 8, g.stack], 0, 1)
}
