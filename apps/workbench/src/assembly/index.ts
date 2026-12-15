import type { Params, Part, SectionKind, Vec3, Winding } from '../domain/types'
import { defaultGeometry, phaseBelt, type Geometry } from '../field/geometry'
import type { Fabricator, XYZ } from './fabricator'

export type Shop = Pick<Fabricator, 'band' | 'disc' | 'block' | 'turn' | 'pipe'>

/** Auxiliary parts use drawing proportions. Keep all declared radii, window
 * dimensions and stack lengths exact by normalizing before construction and
 * returning to mm at the primitive interface. Angles and counts never scale. */
export function layout(kind: SectionKind, physical: Geometry) {
  const base = defaultGeometry(kind)
  function envelope(g: Geometry) {
    if (kind === 'transformer')
      return [g.centerWidth / 2 + g.windowWidth + g.returnWidth, g.windowHeight / 2 + g.yokeHeight]
    return [g.outerR, g.outerR - g.shaftR]
  }
  const nominal = envelope(base)
  const scale = Math.min(...envelope(physical).map((v, i) => v / nominal[i]))
  if (!(scale > 0 && Number.isFinite(scale))) throw new Error('结构需有正的装配空间。')
  const point = ([x, y, z]: XYZ): XYZ => [x * scale, y * scale, z * scale]
  const g = { ...physical }
  for (const key of Object.keys(base)) {
    if (!key.endsWith('Half') && !['slots', 'poles', 'rotorSlots'].includes(key)) g[key] /= scale
  }
  function drawing(shop: Shop): Shop {
    if (scale === 1) return shop
    return {
      band(id, f, ri, ro, a, b, lo, hi, x = 0, y = 0) {
        shop.band(id, f, ri * scale, ro * scale, a * scale, b * scale, lo, hi, x * scale, y * scale)
      },
      disc(id, f, r, a, b, x = 0, y = 0, sides) {
        shop.disc(id, f, r * scale, a * scale, b * scale, x * scale, y * scale, sides)
      },
      block(id, f, center, size, angle, bevel = 0, tilt) {
        shop.block(id, f, point(center), point(size), angle, bevel * scale, tilt)
      },
      turn(id, f, x, z, width, y, height) {
        shop.turn(id, f, x * scale, z * scale, width * scale, y * scale, height * scale)
      },
      pipe(id, f, r, path, closed) {
        shop.pipe(id, f, r * scale, path.map(point), closed)
      },
    }
  }
  return { g, point, drawing }
}

export function geometryOf(kind: SectionKind, params: Params) {
  const g = defaultGeometry(kind)
  for (const key of Object.keys(g)) {
    const value = Number(params[key] ?? g[key])
    if (!(value > 0 && value < 1e5)) throw new Error(key + ' 必须是有效正尺寸')
    g[key] = value
  }
  for (const key of ['slots', 'rotorSlots', 'poles'])
    if (key in g && (!Number.isSafeInteger(g[key]) || g[key] > 360))
      throw new Error(key + ' 超出装配阵列范围')
  return g
}

/** Each lap coil starts at bar n and returns to bar n+1, including the last/first junction. */
export function lapCoil(n: number, slots: number, poles: number) {
  if (slots % poles !== 0 || poles % 2 || n < 1 || n > slots)
    throw new Error('rotor.armature 的单叠绕组要求整数极距与偶数极')
  return {
    start: n,
    end: ((n - 1 + slots / poles) % slots) + 1,
    bar: n,
    nextBar: (n % slots) + 1,
    coil: 'C' + n,
  }
}

export function defaultWindings(kind: SectionKind, params: Params): Winding[] {
  const { slots, poles } = geometryOf(kind, params)
  const winding = (
    id: string,
    name: string,
    turns: number,
    terminals: string[],
    note: string,
    extra: Partial<Winding> = {},
  ): Winding => ({
    id,
    partId: id,
    regionId: id,
    name,
    turns,
    terminals,
    sign: 1,
    verified: true,
    note,
    ...extra,
  })
  if (kind === 'transformer')
    return [
      winding('winding.hv', '高压绕组', 440, ['H1', 'H2'], '外层，同名端 H1。', {
        side: 'hv',
        limb: 'core.center',
      }),
      winding('winding.lv', '低压绕组', 220, ['X1', 'X2'], '内层，同名端 X1。', {
        side: 'lv',
        limb: 'core.center',
      }),
    ]
  if (kind === 'dc') {
    const sides = Array.from({ length: slots }, (_, i) => {
      const { coil, start, end } = lapCoil(i + 1, slots, poles)
      return [
        { coil, slot: start, layer: 1, sign: 1 as const },
        { coil, slot: end, layer: 2, sign: -1 as const },
      ]
    }).flat()
    return [
      winding(
        'rotor.armature',
        '双层单叠电枢',
        10,
        ['A1', 'A2'],
        '每线圈给定匝数。C1 从换向片 1 经槽 1 上层、槽 ' +
          sides[1].slot +
          ' 下层到片 2，末片接回首片。每线圈跨一个极距。',
        { sides },
      ),
      winding('stator.field', '主极励磁', 420, ['F1', 'F2'], '每极匝数，相邻极反向。'),
    ]
  }
  const phases = ['A', 'B', 'C'].map((phase, i) => {
    const terminal = ['U', 'V', 'W'][i]
    const sides = []
    for (let slot = 1; slot <= slots; slot++) {
      const belt = phaseBelt(slot, slots, poles)
      if (belt.phase !== phase || belt.sign !== 1) continue
      const end = ((slot - 1 + slots / poles) % slots) + 1
      const other = phaseBelt(end, slots, poles)
      if (other.phase !== phase || other.sign !== -1) throw new Error('槽 ' + slot + ' 的回边相带冲突')
      const coil = phase + '-' + slot
      sides.push({ slot, layer: 1, sign: 1 as const, coil }, { slot: end, layer: 1, sign: -1 as const, coil })
    }
    return winding(
      'stator.armature.' + phase,
      phase + ' 相绕组',
      18,
      [terminal + '1', terminal + '2'],
      '每线圈给定匝数。单层整距，正边沿 +Z，跨 ' + slots / poles + ' 槽回到同相负边。端部示出线圈跨距。',
      { sides, phase, regionId: 'stator.armature' },
    )
  })
  if (kind === 'im')
    phases.push(
      winding('rotor.cage', '闭合导电笼', 1, [], '导条由两端环短接，1 表示单根导条电流的倍数。无外部端子。'),
    )
  else
    phases.push(
      winding(
        'rotor.field',
        kind === 'round' ? '分布励磁' : '集中励磁',
        kind === 'round' ? 100 : 600,
        ['F1', 'F2'],
        kind === 'round' ? '每槽线圈匝数，槽楔固定。' : '每极匝数，相邻极反向。',
      ),
    )
  return phases
}

const arc = (r: number, deg: number, z: number): Vec3 => [
  r * Math.cos((deg * Math.PI) / 180),
  r * Math.sin((deg * Math.PI) / 180),
  z,
]

/** Anchor and explode coordinates are relative to the stationary assembled datum.
 * Explode vectors add along the path from the root. Order is the release step. */
export function assemblyParts(kind: SectionKind, params: Params): Part[] {
  const { g, point } = layout(kind, geometryOf(kind, params))
  const parts: Part[] = []
  function add(
    group: string,
    id: string,
    name: string,
    role: string,
    anchor: Vec3,
    explode: Vec3,
    order: number,
    parentId?: string,
    regions: string[] = [],
    rotating = false,
    nodes = [id + '.body'],
  ) {
    parts.push({
      group,
      id,
      name,
      role,
      rotating,
      anchor: point(anchor),
      explode: point(explode),
      order,
      parentId,
      regions,
      nodes,
    })
  }
  const L = g.stack / 2
  if (kind === 'transformer') {
    const c = g.centerWidth / 2,
      w = c + g.windowWidth,
      h = g.windowHeight / 2
    const lv = c + g.coreGap,
      ins = lv + g.lvWidth,
      hv = ins + g.insulation
    const y = h + g.yokeHeight
    add('磁路', 'core.center', '中柱', '交链两个绕组，承载总主磁通。', [0, 0, L], [0, 0, -30], 4, undefined, [
      'core.center',
    ])
    add(
      '磁路',
      'core.return',
      '两侧回磁柱',
      '左右旁柱各提供一条回磁支路。',
      [w + g.returnWidth / 2, 0, L],
      [0, 0, -30],
      4,
      'core.center',
      ['core.return'],
    )
    add(
      '磁路',
      'core.yoke',
      '上、下铁轭',
      '连接中柱与两侧回磁柱，构成闭合磁路。',
      [0, h + g.yokeHeight / 2, L],
      [0, 0, -55],
      4,
      'core.center',
      ['core.yoke'],
    )
    add(
      '器身',
      'winding.lv',
      '低压绕组',
      '绕在中柱内层，低压与一次侧含义不同。',
      [lv + g.lvWidth / 2, 0, 0],
      [0, 0, 5],
      3,
      undefined,
      ['winding.lv'],
    )
    add(
      '器身',
      'insulation.main',
      '主绝缘',
      '分隔低压和高压线圈，外侧窗口保留风道。',
      [ins + g.insulation / 2, 0, 0],
      [0, 0, 47],
      3,
    )
    add(
      '器身',
      'winding.hv',
      '高压绕组',
      '同心外层线圈，改变供电侧仍为高压绕组。',
      [hv + g.hvWidth / 2, 0, 0],
      [0, 0, 97],
      3,
      undefined,
      ['winding.hv'],
    )
    for (const side of ['lv', 'hv']) {
      const x = (side === 'lv' ? -1 : 1) * 30
      add(
        '出线',
        'terminal.' + side,
        side === 'lv' ? '低压端子 X1 / X2' : '高压端子 H1 / H2',
        '编号 1 为合成绕组的原始同名端，实际端序见绕组表。',
        [x + 8, y + 23, 0],
        [0, 47, 0],
        1,
      )
      add(
        '出线',
        'lead.' + side,
        side === 'lv' ? '低压引线' : '高压引线',
        '引出线与端子一一对应，示意走向。',
        [x + 8, y + 7, 0],
        [0, 0, 0],
        1,
        'terminal.' + side,
      )
    }
    add(
      '机械支承',
      'clamp',
      '夹紧件',
      '压紧叠片与绝缘垫，不参与等效电路。',
      [0, y - 6, L + 7],
      [0, 0, -119],
      2,
    )
    add('机械支承', 'base', '支座', '支承器身并保留自然通风间隙。', [0, -y - 8, 0], [0, -35, 0], 2)
    return parts
  }

  const R = g.outerR,
    s = g.shaftR
  const dc = kind === 'dc',
    round = kind === 'round'
  const frame = '机座与附件',
    rotor = '转子总成',
    stator = '定子总成',
    support = '支承与冷却'
  add(frame, 'frame.housing', '散热机座', '固定定子并通过外侧筋片散热。', [-R - 8, 0, 0], [0, 0, -147], 2)
  add(
    frame,
    'frame.feet',
    '底脚',
    '承载、定位和固定机座。',
    [R * 0.8, -R - 26, 0],
    [0, -18, 0],
    3,
    'frame.housing',
  )
  add(
    frame,
    'frame.terminal',
    '接线盒与端子',
    '端子分组与接线面板一致，接法由端口决定。',
    [0, R + 63, 0],
    [0, 23, 0],
    2,
    'frame.housing',
  )
  add(
    stator,
    'stator.core',
    dc ? '定子磁轭' : '定子叠片与齿槽',
    dc ? '连接相邻主极。' : '齿部将磁通引入铁轭，槽容纳绕组。',
    [R - 5, 0, L],
    [0, 0, -76],
    3,
    undefined,
    ['stator.core'],
  )
  if (!dc)
    for (const phase of ['A', 'B', 'C']) {
      const slot = Array.from({ length: g.slots }, (_, i) => i).find(
        (n) => phaseBelt(n + 1, g.slots, g.poles).phase === phase,
      )!
      add(
        stator,
        'stator.armature.' + phase,
        phase + ' 相定子绕组',
        '沿槽边和整距端部追踪该相，点叉表示轴向参考方向。',
        arc((g.boreR + g.slotEndR) / 2, (slot * 360) / g.slots, L),
        [0, 0, 12],
        4,
        'stator.core',
        ['stator.armature'],
      )
    }
  add(
    rotor,
    'rotor.shaft',
    '转轴',
    '转子和外部机械负载的连接轴。',
    [0, s, L + 103],
    [0, 0, 150],
    3,
    undefined,
    ['rotor.shaft'],
    true,
  )
  add(
    rotor,
    'rotor.core',
    dc ? '电枢叠片' : kind === 'sm' ? '转子磁轭' : '转子叠片与齿槽',
    '与轴同心的主磁路铁芯。',
    [s + 5, 0, L],
    [0, 0, 0],
    3,
    'rotor.shaft',
    ['rotor.core'],
    true,
  )
  if (dc || kind === 'sm') {
    const root = dc ? 'stator' : 'rotor',
      core = root + '.core',
      group = dc ? stator : rotor
    add(
      group,
      root + '.pole',
      '主极极身',
      '沿极中心线布置，励磁线圈围绕极身。',
      [(g.stemR + g.yokeR) / 2, 0, L],
      [0, 0, 0],
      3,
      core,
      [core],
      !dc,
    )
    add(
      group,
      root + '.shoe',
      '极靴',
      '扩大极面，极下气隙比极间小。',
      [(g.stemR + (dc ? g.boreR : g.rotorR)) / 2, 0, L],
      [0, 0, 0],
      3,
      core,
      [core],
      !dc,
    )
    add(
      group,
      root + '.field',
      '集中励磁绕组',
      '两条轴向有效边电流相反，相邻极交替。图形圈数仅用于示意。',
      arc((g.coilInnerR + g.coilOuterR) / 2, (g.coilHalf + g.neckHalf) / 2, L),
      [0, 0, 0],
      3,
      core,
      [root + '.field'],
      !dc,
    )
  }
  if (kind === 'im')
    add(
      rotor,
      'rotor.cage',
      '导条与两端短路环',
      '双端短路的导电笼，没有可外接的转子电阻端子。',
      [g.rotorR - 5, 0, L + 7],
      [0, 0, 16],
      4,
      'rotor.shaft',
      ['rotor.cage'],
      true,
      ['rotor.cage.bars', 'rotor.cage.front', 'rotor.cage.rear'],
    )
  if (round) {
    const firstSlot = 90 / g.poles + 90 / g.rotorSlots
    add(
      rotor,
      'rotor.field',
      '分布励磁绕组',
      '导体分布在圆柱转子的槽内，直轴穿过未开槽的大齿。',
      arc(g.rotorSlotR + Math.min(4, (g.rotorR - g.rotorSlotR) / 2), firstSlot, L),
      [0, 0, 0],
      3,
      'rotor.core',
      ['rotor.field'],
      true,
    )
    add(
      rotor,
      'rotor.wedges',
      '槽楔',
      '固定槽内绕组。',
      arc(g.rotorR - Math.min(1, (g.rotorR - g.rotorSlotR) * 0.05), firstSlot, L),
      [0, 0, 8],
      4,
      'rotor.core',
      [],
      true,
    )
    add(
      rotor,
      'rotor.bands',
      '端部护环',
      '约束励磁端部。',
      [g.rotorR, 0, L + 9],
      [0, 0, 28],
      4,
      'rotor.core',
      [],
      true,
    )
  }
  if (dc) {
    add(
      rotor,
      'rotor.armature',
      '电枢绕组与端部',
      '双层整距单叠绕组。C1 的两端连接相邻换向片。',
      [g.rotorR - 4, 0, L],
      [0, 0, 0],
      3,
      'rotor.core',
      ['rotor.armature'],
      true,
    )
    add(
      rotor,
      'rotor.commutator',
      '分段换向器',
      '铜片间相互绝缘，随轴转动。',
      [s + 12, 0, L + 38],
      [0, 0, 0],
      3,
      'rotor.shaft',
      [],
      true,
    )
    add(
      rotor,
      'rotor.mica',
      '片间绝缘',
      '云母绝缘将相邻换向片隔开。',
      arc(s + 12, 180 / g.slots, L + 38),
      [0, 0, 0],
      3,
      'rotor.commutator',
      [],
      true,
    )
  } else if (kind !== 'im')
    add(
      rotor,
      'rotor.rings',
      '双集电环',
      '两个连续金属环分别引入和引出励磁电流。',
      [s + 12, 0, L + 38],
      [0, 0, 0],
      3,
      'rotor.shaft',
      [],
      true,
    )
  if (kind !== 'im') {
    add(
      frame,
      'supply.brushes',
      '固定电刷',
      '通过滑动接触向旋转件供电，电刷保持静止。',
      [0, s + 17, L + 38],
      [0, 79, 48],
      2,
    )
    add(
      frame,
      'supply.holder',
      '刷握与压簧',
      '保持刷片与铜面接触。',
      [0, s + 34, L + 38],
      [0, 17, 0],
      3,
      'supply.brushes',
    )
  }
  for (const side of [-1, 1]) {
    const which = side > 0 ? 'front' : 'rear',
      z = side * (L + (side > 0 ? 69 : 43))
    add(
      support,
      which + '.cover',
      side > 0 ? '前端盖' : '后端盖',
      '固定轴承外圈并连接机座。',
      [s + 24, 0, z],
      [0, 0, side * 305],
      1,
    )
    add(
      support,
      which + '.bearing',
      '轴承',
      '定位转轴并承受径向载荷。',
      [s + 8, 0, z],
      [0, 0, -side * 76],
      2,
      which + '.cover',
    )
  }
  add(
    support,
    'fan.impeller',
    '冷却风扇',
    '随轴旋转，提供冷却气流。',
    [s + 6, 0, -L - 72],
    [0, 0, -363],
    1,
    undefined,
    [],
    true,
  )
  add(support, 'fan.guard', '风罩', '固定防护网，风扇在罩内转动。', [R, 0, -L - 83], [0, 0, -420], 1)
  return parts
}
