import type { Family, Machine } from '../domain/types'
import type { Observation } from '../lab/session'
import { labTask } from '../lab/tasks'
import { digest } from '../domain/identity'
import { inputHash } from '../runtime/jobs'

interface Lesson {
  locate: string
  equation: string
  procedure: string[]
  review: string[]
}

const lessons: Record<Family, Lesson> = {
  dc: {
    locate: '从电枢叠片找到槽内导体，追踪一组线圈到相邻换向片。对比静止电刷和转动的换向器。',
    equation: 'P轴 = T轴 × 2πn / 60　　Uₐ = Eₐ + RₐIₐ + ΔU刷',
    procedure: [
      '选择按轴负载求解。他励时固定电枢电压和励磁电压，并励时核对共用端电压。',
      '在实验台检查后启动，先取一个较轻的轴负载。记录后增大负载，提交并重算，再取一点。',
      '横轴用轴转矩，纵轴分别选转速和电枢电流。回看两个点，选择“查看电路”核对反电势和铜损。',
    ],
    review: [
      '增加负载时，哪一项压降的增加解释了转速变化？',
      '用轴功率与电磁转换功率的差值，能找到哪一项损耗？',
    ],
  },
  im: {
    locate: '隐藏转子叠片，查看导条与两端短路环。再从定子绕组选择一相，到截面查它的正边与回边。',
    equation: 'nₛ = 120 f / P　　s = (nₛ − n) / nₛ　　f₂ = |s| f',
    procedure: [
      '使用“按轴负载求解”，固定线电压、接法和频率。P 表示总极数，转速用 r/min。',
      '启动后分别测轻载与较大的轴负载。每次改变轴转矩后先提交，再记录线电流、转速和转差率。',
      '查看转差率随轴转矩的变化，再查气隙功率和转子铜损。空载、堵转请在电路页单独校核。',
    ],
    review: ['转子实际电流频率为什么随负载变化？', '堵转时转矩可以非零，为什么轴功率仍为零？'],
  },
  sm: {
    locate: '隔离转子励磁绕组，沿集电环找到电刷。对照静止的三相电枢，再在截面上辨认 d、q 轴。',
    equation: 'S = 3U相 I相*　　Q = Im(S)　　nₛ = 120 f / P',
    procedure: [
      '选择已同步的电动工况。固定线电压、频率、接法和轴负载，仅开放励磁电流。',
      '从较小励磁开始分次采点。每次提交并重算，记录线电流和无功。在无功接近零处，增加一个中间点。',
      '比较 V 形曲线的离散最小点和无功换向区间。回看两侧相量，按电流流入设备为正解释超前与滞后。',
    ],
    review: ['励磁改变后，什么量决定同步转速？', '仪表显示功率因数 1.000 时，怎样用未舍入的无功判断方向？'],
  },
  tx: {
    locate: '隔离中柱、两条回磁支路及高低压绕组。高压端 H1/H2 与低压端 X1/X2 的实体位置不随供电侧改变。',
    equation: 'P铁 = P₁ − I₁²R₁　　R铁 = |Uₘ|² / P铁　　Xₘ = |Uₘ| / Iμ',
    procedure: [
      '选择试验侧，保持另一侧开路，核对本侧额定电压、频率和量程。固定频率，只调电压。',
      '在本侧额定电压内取两个不同的正电压，每次记录空载电流、输入有功和供电侧。',
      '在“全部读数”中用励磁支路电压与扣除一次铜损后的铁损复算。换侧后重新检查，分组比较。',
    ],
    review: [
      '空载时二次电流为零，一次侧为什么仍有电流？',
      '为什么换侧后的等效阻抗按匝比平方变化，而实体绕组没有移动？',
    ],
  },
}
export function lessonFor(m: Machine) {
  const task = labTask(m)
  return { ...lessons[m.family], name: task.name, question: task.question, explanation: task.explanation }
}

const f = (x: number) => (Number.isFinite(x) ? String(Number(x.toPrecision(7))) : '—')

/** Re-read one archived operating point. Never use current edit fields or
 * combine a measurement with a separately supplied static field. */
export function lessonCheck(m: Machine, row?: Observation) {
  if (!row?.valid || row.run.status !== 'success' || !row.run.result || row.experiment !== labTask(m).id)
    return
  const s = row.run.snapshot
  if (
    s.analysis !== 'steady' ||
    s.machineId !== m.id ||
    s.machineRevision !== m.revision ||
    s.definitionHash !== digest(m) ||
    s.digest !== inputHash(s)
  )
    return
  const { values: v, vectors } = row.run.result
  const sequence = row.sequence
  const checked = (value: number, unit: string, expression: string, explanation: string, stored: number) => {
    if (
      Number.isFinite(value) &&
      Number.isFinite(stored) &&
      Math.abs(value - stored) <= 1e-8 * Math.max(1, Math.abs(value))
    )
      return { sequence, value, display: f(value) + (unit ? ' ' + unit : ''), expression, explanation }
  }
  switch (m.family) {
    case 'dc':
      return checked(
        (v.load * 2 * Math.PI * v.speed) / 60,
        'W',
        '轴输出 ≈ ' + f(v.load) + ' N·m × 2π × ' + f(v.speed) + ' / 60',
        '把每分钟转数换成机械角速度。转换功率中还有 ' + f(v.rotLoss) + ' W 的旋转损耗。',
        v.shaftPower,
      )
    case 'im': {
      const ns = (120 * v.frequency) / Number(s.input.params.poles)
      return checked(
        (ns - v.speed) / ns,
        '',
        '转差率 ≈ (' + f(ns) + ' − ' + f(v.speed) + ') / ' + f(ns),
        '同步转速为 ' +
          f(ns) +
          ' r/min，电源频率为 ' +
          f(v.frequency) +
          ' Hz。由 |s|f 可复核转子频率 ' +
          f(v.rotorFrequency) +
          ' Hz。',
        v.slip,
      )
    }
    case 'sm': {
      if (!vectors.U || !vectors.I) return
      const [ur, ui] = vectors.U,
        [ir, ii] = vectors.I
      const q = 3 * (ui * ir - ur * ii)
      return checked(
        q,
        'var',
        '无功 ≈ 3 × [' + f(ui) + ' × ' + f(ir) + ' − ' + f(ur) + ' × (' + f(ii) + ')]',
        '使用每相电压和电流的实、虚部计算。' +
          (q > 0 ? '吸收无功，电流滞后。' : q < 0 ? '送出无功，电流超前。' : '本点的无功为零。'),
        v.reactive,
      )
    }
    case 'tx': {
      const iron = v.power - v.primaryCopper
      if (!(iron > 0)) return
      return checked(
        v.branchVoltage ** 2 / iron,
        'Ω',
        '并联铁损电阻 ≈ ' + f(v.branchVoltage) + '² / (' + f(v.power) + ' − ' + f(v.primaryCopper) + ')',
        '以' +
          (s.input.params.supply === 'hv' ? '高压侧' : '低压侧') +
          '为一次侧。分母是一次输入有功扣除铜损后的铁损，分子采用励磁支路电压的平方。',
        v.estimatedRfe,
      )
    }
  }
}
