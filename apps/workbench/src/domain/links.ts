import type { Binding, Input, Linked, Machine, Params, SectionKind, Selection } from './types'

export function applies(when: Binding['when'], params: Params) {
  return (
    !when ||
    Object.entries(when).every(([key, allowed]) =>
      Array.isArray(allowed) ? allowed.includes(String(params[key])) : params[key] === allowed,
    )
  )
}

/** Only content factories know the subject names. View selection itself is
 * always a one-hop relation, never an inferred electrical connection. */
export function bindingsFor(kind: SectionKind): Binding[] {
  const result: Binding[] = []
  function add(
    id: string,
    type: Binding['kind'],
    parts: string[],
    regions: string[],
    elements: string[],
    quantities: string[],
    note: string,
    when?: Binding['when'],
  ) {
    result.push({ id, kind: type, parts, regions, elements, quantities, note, when })
  }
  if (kind === 'transformer') {
    const core = ['core.center', 'core.yoke', 'core.return']
    for (const side of ['hv', 'lv']) {
      const high = side === 'hv',
        sideName = high ? '高压' : '低压'
      const key = high ? 'Hv' : 'Lv',
        role = 'winding.' + side
      const ports = [role, 'lead.' + side, 'terminal.' + side]
      for (const supply of ['hv', 'lv']) {
        const primary = side === supply
        const actual = primary ? '本次一次侧' : '本次二次侧'
        const quantities = primary
          ? ['current', 'primaryCopper', 'voltage']
          : ['secondaryCurrent', 'secondaryCopper', 'secondaryVoltage']
        add(
          'coil.' + side + '.' + supply,
          'solid',
          ports,
          [role],
          ['r' + key],
          quantities,
          sideName +
            '绕组是' +
            actual +
            '。' +
            (primary ? '电阻取供电侧实际值。' : '图中的折算电阻等于原电阻乘以一次与二次匝数比的平方。'),
          { supply },
        )
      }
      add(
        'leak.' + side,
        'effect',
        [role, 'insulation.main'],
        [role, 'insulation.main', 'air'],
        ['x' + key],
        [],
        sideName + '绕组的漏抗表示未同时交链两侧绕组的磁通，不对应独立线圈。',
      )
    }
    add(
      'magnetizing',
      'effect',
      core,
      core,
      ['xm'],
      ['magnetizingCurrent', 'estimatedXm', 'branchVoltage', 'reactive'],
      '中柱的主磁通经上、下铁轭和两旁柱形成回路。励磁电抗表征建立主磁通所需的无功。',
    )
    add(
      'iron',
      'effect',
      core,
      core,
      ['rfe'],
      ['ironLoss', 'ironCurrent', 'estimatedRfe', 'power'],
      '并联铁损电阻代表叠片中的磁滞与涡流损耗，空载输入还包括一次绕组铜损。',
    )
    return result
  }
  const armature = ['A', 'B', 'C'].map((phase) => 'stator.armature.' + phase)
  const magnetic = ['stator.core', 'rotor.core']
  const path = [...magnetic, 'gap']
  add(
    'shaft',
    'solid',
    ['rotor.shaft'],
    ['rotor.shaft'],
    [],
    ['load', 'speed', 'shaftPower', 'rotLoss'],
    '轴端转矩与机械角速度相乘得到轴功率。机械功率须先扣除已声明的旋转损耗。',
  )
  if (kind === 'dc') {
    add(
      'copper',
      'solid',
      ['rotor.armature'],
      ['rotor.armature'],
      ['ra'],
      ['current', 'armatureCopper', 'resistiveDrop'],
      '换向器把外部直流端口接到旋转电枢。电枢导体的焦耳热等于电流平方乘电枢电阻。',
    )
    add(
      'contact',
      'contact',
      ['supply.brushes', 'rotor.commutator'],
      [],
      ['brush'],
      ['brushLoss', 'brushDrop'],
      '固定电刷与随轴分段换向片之间是滑动接触面，图中压降为一对刷子的总值。',
    )
    add(
      'dc-emf',
      'coupled',
      ['rotor.armature', 'stator.field', 'rotor.shaft'],
      [...path, 'rotor.armature', 'stator.field'],
      ['emf'],
      ['emf', 'torque', 'convertedPower'],
      '电枢切割主极磁场产生反电动势。EₐIₐ 等于电磁转矩乘角速度，反电动势与电源相抵。',
    )
    add(
      'dc-field',
      'solid',
      ['stator.field', 'stator.pole', 'stator.shoe'],
      ['stator.field', 'stator.core'],
      ['rf', 'lf'],
      ['field', 'fieldVoltage', 'fieldCopper'],
      '主极线圈的电阻决定励磁铜损，电感表征储磁。并励共用端电压，他励由独立电源供电。',
    )
    return result
  }
  add(
    'armature',
    'solid',
    armature,
    ['stator.armature'],
    [kind === 'im' ? 'r1' : 'ra'],
    ['statorCopper', 'current', 'lineCurrent', 'phaseVoltage', 'voltage', 'power'],
    '三相定子导体的电阻产生铜损。等效图按每相有效值建立，功率表显示三相总量。',
  )
  if (kind === 'im') {
    add(
      'im-stator',
      'effect',
      armature,
      ['stator.armature', 'gap'],
      ['x1'],
      [],
      '定子漏抗反映仅交链定子绕组的漏磁。',
    )
    add(
      'im-iron',
      'effect',
      ['stator.core'],
      ['stator.core'],
      ['rfe'],
      ['ironLoss'],
      '并联电阻表征定子铁损。',
    )
    add(
      'im-main',
      'effect',
      magnetic,
      path,
      ['xm'],
      ['reactive', 'gapPower'],
      '气隙主磁通由励磁电流建立。气隙功率跨越气隙传至转子。',
    )
    add(
      'im-cage',
      'solid',
      ['rotor.cage'],
      ['rotor.cage'],
      ['r2'],
      ['rotorResistance', 'rotorCopper', 'rotorFrequency', 'slip'],
      '导条在两端通过短路环闭合。折算电阻对应转子导体损耗，实际频率为转差率乘电源频率。',
    )
    add(
      'im-leak',
      'effect',
      ['rotor.cage', 'rotor.core'],
      ['rotor.cage', 'gap'],
      ['x2'],
      [],
      '转子漏抗按定子频率和定子基准表示漏磁效应。',
    )
    add(
      'im-conversion',
      'equivalent',
      [],
      [],
      ['rcvt'],
      ['rcvt', 'torque', 'convertedPower'],
      '机械端的功率转换用 (1−s)R₂′/s 表示，耗用的等效功率为 (1−s)Pᵍ。它没有可拆实体或可接端子。',
    )
    return result
  }
  const poles = kind === 'round' ? ['rotor.core'] : ['rotor.core', 'rotor.pole', 'rotor.shoe']
  const rotor = ['rotor.field', 'rotor.rings', 'supply.brushes']
  add(
    'sm-field',
    'solid',
    rotor,
    ['rotor.field'],
    ['rf', 'lf'],
    ['field', 'fieldVoltage', 'fieldCopper'],
    '静止电刷通过两只连续集电环向转子励磁绕组送入直流。励磁与电枢之间是磁耦合。',
  )
  add(
    'sm-emf',
    'coupled',
    ['rotor.field', 'rotor.shaft', ...armature],
    ['rotor.field', 'gap', 'stator.armature'],
    ['emf'],
    ['emf', 'convertedPower', 'torque', 'delta'],
    '内电势由旋转励磁磁场与电枢绕组交链产生。功角是端电压角减内电势角。',
  )
  if (kind === 'round') {
    add(
      'xs',
      'effect',
      [...poles, 'stator.core', ...armature],
      [...path, 'stator.armature'],
      ['xs'],
      ['id', 'iq', 'reactive'],
      '隐极转子外圆连续，本模型采用相同的直交轴电抗 Xs。',
    )
  } else {
    for (const axis of ['d', 'q']) {
      add(
        'axis.' + axis,
        'effect',
        [...poles, 'stator.core', ...armature],
        [...path, 'stator.armature'],
        ['x' + axis],
        ['i' + axis, 'reactive'],
        axis === 'd'
          ? '直轴穿过磁极中心。Xd 表示沿该轴的电枢反应和漏磁效应。'
          : '交轴穿过极间，沿正转向超前直轴 90° 电角。Xq 表征该方向的等效磁路。',
      )
    }
  }
  return result
}

export function resolveSelection(
  machine: Machine,
  params: Params,
  selection?: Selection,
  windings: Input['windings'] = machine.windings,
): Linked {
  const empty: Linked = { parts: [], regions: [], elements: [], quantities: [], notes: [] }
  if (!selection) return empty
  const { kind, id } = selection
  const port = kind === 'port' ? machine.ports.find((p) => p.id === id) : undefined
  const winding = windings.find((w) => w.id === (kind === 'winding' ? id : port?.windingId))
  const part = machine.parts.find((p) => p.id === (kind === 'part' ? id : winding?.partId))
  if (part) {
    empty.parts = [part.id]
    empty.regions = part.regions
    empty.notes = [part.role]
  } else if (kind === 'region' && machine.regions.includes(id)) {
    empty.regions = [id]
    empty.parts = machine.parts.filter((p) => p.regions.includes(id)).map((p) => p.id)
  } else if (kind === 'element' && machine.elements.includes(id)) empty.elements = [id]
  else if (kind === 'quantity' && machine.quantities.includes(id)) empty.quantities = [id]
  else if (port) empty.notes = [port.name + ' · ' + port.direction]
  else {
    empty.notes = ['当前设备修订中找不到该对象，请重新选择。']
    return empty
  }
  const matches = machine.bindings.filter(
    (b) =>
      applies(b.when, params) &&
      (part
        ? b.parts.includes(part.id)
        : kind === 'region'
          ? b.regions.includes(id)
          : kind === 'element'
            ? b.elements.includes(id)
            : kind === 'quantity' && b.quantities.includes(id)),
  )
  // An armature phase can explain a distributed effect without selecting all
  // phases. Start from the selected object and project only to other domains.
  const combined = (key: 'parts' | 'regions' | 'elements' | 'quantities') => [
    ...new Set([...empty[key], ...matches.flatMap((b) => b[key])]),
  ]
  return {
    parts: part ? empty.parts : combined('parts'),
    regions: kind === 'region' || part ? empty.regions : combined('regions'),
    elements: kind === 'element' ? empty.elements : combined('elements'),
    quantities: kind === 'quantity' ? empty.quantities : combined('quantities'),
    notes: [
      ...new Set([
        ...empty.notes,
        ...matches.map((b) => b.note),
        ...(!matches.length && !empty.notes.length ? ['这个量没有独立的可拆部件。'] : []),
      ]),
    ],
  }
}
