import type { Diagnostic, Family, Input, Machine, Params, Port, SectionKind, Wire } from '../domain/types'

export type { Wire }
type BranchKind = 'winding' | 'coupling' | 'shaft' | 'ammeter' | 'voltmeter' | 'power' | 'load' | 'source'
export interface Branch {
  kind: BranchKind
  name: string
  terminals: string[]
}
export interface BenchNetwork {
  ports: Port[]
  /** Components and couplings are not conductors. Only wires define equipotential nodes. */
  branches: Branch[]
  wires: Wire[]
  open: string[]
  method: string
  missing: string[]
}
export interface WiringError extends Diagnostic {
  ports: string[]
  code: string
}

/** Guided teaching network. The reference wiring describes required nodes, not a
 * required order or route for the user's wires. Internal coil ends remain named
 * when changing Y/Δ, the supply sequence, or the transformer reference side. */
export function benchNetwork(family: Family, p: Params, machinePorts?: Port[]): BenchNetwork {
  const threePhase = family === 'im' || family === 'sm'
  const mainKind = family === 'dc' ? 'dc' : 'ac'
  const ports: Port[] = []
  const branches: Branch[] = []
  const wires: Wire[] = []
  const open: string[] = []
  const missing: string[] = []
  const node = (head: string, ...rest: string[]) => {
    for (const id of rest) wires.push([head, id])
  }
  const branch = (kind: BranchKind, name: string, ...terminals: string[]) =>
    branches.push({ kind, name, terminals })
  function add(
    id: string,
    name: string,
    polarity: string,
    direction: string,
    kind: Port['kind'] = mainKind,
    windingId?: string,
    side?: string,
  ) {
    const builtin = windingId || id === 'shaft'
    const matching = builtin && machinePorts?.find((port) => port.id === id)
    if (machinePorts && builtin && (!matching || matching.kind !== kind)) missing.push(id)
    ports.push(
      matching
        ? { ...matching, side: side ?? matching.side }
        : { id, name, kind, polarity, direction, windingId, side },
    )
  }
  function pair(
    kind: BranchKind,
    name: string,
    a: string,
    b: string,
    domain: Port['kind'] = mainKind,
    windingId?: string,
    side?: string,
  ) {
    const probing = kind === 'voltmeter'
    const supplying = kind === 'source'
    add(a, name, '+', probing ? '正测点' : supplying ? '流出' : '流入', domain, windingId, side)
    add(b, name, '−', probing ? '负测点' : supplying ? '流入' : '流出', domain, windingId, side)
    branch(kind, name, a, b)
  }

  pair('voltmeter', threePhase ? '线电压表' : '端电压表', 'V+', 'V-')
  pair('ammeter', threePhase ? '线电流表' : '电流表', 'I+', 'I-')
  pair('power', threePhase ? '功率表 A 电流线圈' : '功率表电流线圈', 'W+', 'W-')
  pair('voltmeter', '功率表电压线圈', 'W.U+', 'W.U-')

  if (threePhase) {
    for (const [i, phase] of ['U', 'V', 'W'].entries()) {
      const label = 'ABC'[i]
      add('L' + (i + 1), '三相电源', label, '流出')
      pair('winding', label + ' 相绕组', phase + '1', phase + '2', 'ac', 'stator.armature.' + label)
    }
    branch('source', '三相电源', 'L1', 'L2', 'L3')
    pair('power', '功率表 C 电流线圈', 'WC+', 'WC-')
    pair('voltmeter', '功率表 C 电压线圈', 'WC.U+', 'WC.U-')
    const [lB, lC] = p.sequence === 'ACB' ? ['L3', 'L2'] : ['L2', 'L3']
    node('L1', 'I+')
    node('I-', 'W+')
    node('U1', 'W-', 'V+', 'W.U+')
    node('V1', lB, 'V-', 'W.U-', 'WC.U-')
    node(lC, 'WC+')
    node('W1', 'WC-', 'WC.U+')
    if (p.connection === 'D') {
      node('U1', 'W2')
      node('V1', 'U2')
      node('W1', 'V2')
    } else node('U2', 'V2', 'W2')
  } else {
    pair('source', family === 'tx' ? '单相电源' : '电枢电源', 'S+', 'S-')
    let a = 'A1',
      b = 'A2'
    if (family === 'dc') {
      pair('winding', '电枢', a, b, 'dc', 'rotor.armature')
    } else {
      const hv = p.supply === 'hv'
      pair('winding', '高压绕组', 'H1', 'H2', 'ac', 'winding.hv', hv ? '一次 · 试验侧' : '二次')
      pair('winding', '低压绕组', 'X1', 'X2', 'ac', 'winding.lv', hv ? '二次' : '一次 · 试验侧')
      branch('coupling', '铁芯磁耦合', 'H1', 'X1')
      ;[a, b] = hv ? ['H1', 'H2'] : ['X1', 'X2']
      const [x, y] = hv ? ['X1', 'X2'] : ['H1', 'H2']
      if (p.secondary === 'loaded') {
        pair('load', '二次负载', 'Z+', 'Z-')
        node(x, 'Z+')
        node(y, 'Z-')
      } else open.push(x, y)
    }
    node('S+', 'I+')
    node('I-', 'W+')
    node(a, 'W-', 'V+', 'W.U+')
    node(b, 'S-', 'V-', 'W.U-')
  }

  if (family === 'sm' || family === 'dc') {
    const shunt = family === 'dc' && p.excitation === 'shunt'
    pair('winding', '励磁绕组', 'F1', 'F2', 'dc', family === 'sm' ? 'rotor.field' : 'stator.field')
    pair('ammeter', '励磁电流表', 'If+', 'If-', 'dc')
    if (!shunt) pair('source', '直流励磁电源', 'E+', 'E-', 'dc')
    node(shunt ? 'S+' : 'E+', 'If+')
    node('If-', 'F1')
    node(shunt ? 'S-' : 'E-', 'F2')
    branch('coupling', '主磁通耦合', family === 'sm' ? 'U1' : 'A1', 'F1')
  }
  if (family !== 'tx') {
    add('shaft', '被试机轴', '驱动端', '输出', 'mechanical')
    add('T.in', '转矩转速仪', '轴端', '输入', 'mechanical')
    add('T.out', '转矩转速仪', '负载端', '输出', 'mechanical')
    add('load', '测功机', '负载', '输入', 'mechanical')
    branch('shaft', '同轴传感器', 'T.in', 'T.out')
    node('shaft', 'T.in')
    node('T.out', 'load')
  }
  const method = threePhase
    ? '三相三线 · 两瓦特表法，电压取 UV、WV，电流流入同名端'
    : family === 'dc'
      ? '直流功率 · 电枢输入为正，励磁单列'
      : '单相 · 试验侧输入为正，同名端为正'
  return { ports, branches, wires, open, missing, method }
}

/** Only partition membership matters. The canonical order also works with
 * equivalent star vs. daisy-chain wiring of the same measurement node. */
export function canonicalNodes(wires: Wire[]): string[][] {
  const parents = new Map<string, string>()
  function root(id: string): string {
    const path: string[] = []
    while (parents.has(id) && parents.get(id) !== id) {
      path.push(id)
      id = parents.get(id)!
    }
    for (const key of path) parents.set(key, id)
    return id
  }
  for (const [a, b] of wires) {
    const left = root(a),
      right = root(b)
    parents.set(left, left)
    parents.set(right, left)
  }
  const groups = new Map<string, string[]>()
  for (const id of [...parents.keys()].sort()) {
    const key = root(id)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(id)
  }
  return [...groups.values()]
}

export function inspectWiring(net: BenchNetwork, wires: Wire[]): WiringError[] {
  const errors: WiringError[] = []
  function reject(code: string, ports: string[], message: string) {
    errors.push({
      code,
      ports,
      field: 'wires',
      message: ports.join('、') + ' · ' + message,
      remedy: '按端子参考方向重新连接，或恢复指导接线',
    })
  }
  const byId = new Map(net.ports.map((p) => [p.id, p]))
  for (const id of net.missing) reject('unsupported', [id], '设备缺少兼容的实际端口')
  const valid: Wire[] = []
  for (const [a, b] of wires) {
    if (!byId.has(a) || !byId.has(b)) reject('unknown', [a, b], '当前设备或接法没有此外接端口')
    else if (a === b) reject('loop', [a], '不能连接端子自身')
    else if (byId.get(a)!.kind !== byId.get(b)!.kind) reject('domain', [a, b], '直流、交流和机械端口不可混接')
    else if (net.open.includes(a) || net.open.includes(b)) reject('open', [a, b], '非供电侧须保持开路')
    else valid.push([a, b])
  }
  const expected = canonicalNodes(net.wires)
  const actual = canonicalNodes(valid)
  const owner = new Map<string, number>()
  expected.forEach((group, i) => group.forEach((id) => owner.set(id, i)))
  const nodeOf = (id: string) => actual.find((group) => group.includes(id))
  for (const branch of net.branches) {
    if (!['ammeter', 'voltmeter', 'power', 'shaft'].includes(branch.kind)) continue
    const [a, b] = branch.terminals
    const opposite = (x: string, y: string) =>
      nodeOf(x)?.some((id) => id !== y && owner.get(id) === owner.get(y))
    if (opposite(a, b) && opposite(b, a)) reject('polarity', [a, b], branch.name + '极性或方向接反')
  }
  for (const group of actual) {
    if (new Set(group.map((id) => owner.get(id))).size > 1)
      reject('short', group, '不同参考节点被短接，检查相序、支路或仪表旁路')
  }
  for (const group of expected) {
    const left = group.filter((id) => !nodeOf(id))
    if (left.length) reject('missing', left, '漏接端子，应同节点连接 ' + group.join('、'))
    else if (!group.every((id) => nodeOf(id) === nodeOf(group[0])))
      reject('split', group, '应为同一节点，当前支路断开')
  }
  // Trace conductive branches. A voltmeter or coupling cannot close a current path.
  const reach = [...valid]
  for (const b of net.branches) {
    if (['voltmeter', 'coupling', 'shaft'].includes(b.kind)) continue
    for (const id of b.terminals.slice(1)) reach.push([b.terminals[0], id])
  }
  const networks = canonicalNodes(reach)
  // A loaded secondary closes through its load, never through a primary-side source.
  const supplies = net.branches
    .filter((b) => b.kind === 'source' || b.kind === 'load')
    .flatMap((b) => b.terminals)
  for (const b of net.branches.filter((b) => b.kind === 'winding')) {
    if (b.terminals.some((id) => net.open.includes(id))) continue
    const group = networks.find((node) => node.includes(b.terminals[0]))
    if (!group?.some((id) => supplies.includes(id))) reject('isolated', b.terminals, '绕组孤立，缺少电源通路')
  }
  return errors
}

export function devicePorts(kind: SectionKind): Port[] {
  const family = kind === 'transformer' ? 'tx' : kind === 'round' ? 'sm' : kind
  return benchNetwork(family, {})
    .ports.filter((port) => port.windingId || port.id === 'shaft')
    .map(({ side, ...port }) => port)
}

export function defaultWires(machine: Machine, params: Params) {
  return benchNetwork(machine.family, params, machine.ports).wires
}

export function validateWires(machine: Machine, input: Input) {
  return inspectWiring(benchNetwork(machine.family, input.params, machine.ports), input.wires)
}
