import type { Quantity, SectionKind } from '../domain/types'

const value = (label: string, unit: string, direction: string): Quantity => ({ label, unit, direction })
const heat = (label: string) => value(label, 'W', '耗散为正')
const input = '以电流流入设备为正'
const rms = '每相有效值，A 绕组电压为相角零点'

export function quantities(kind: SectionKind): Record<string, Quantity> {
  const dc = kind === 'dc'
  const tx = kind === 'transformer'
  const sync = kind === 'sm' || kind === 'round'
  const result: Record<string, Quantity> = {
    voltage: value(
      dc ? '电枢电压' : tx ? '一次电压' : '线电压',
      'V',
      dc ? 'A1 对 A2' : tx ? '同名端对非同名端，有效值' : '线间有效值',
    ),
    current: value(dc ? '电枢电流' : tx ? '一次电流' : '定子相电流', 'A', dc ? input : rms + '，流入为正'),
    power: value(dc ? '电枢输入' : tx ? '一次有功' : '定子有功', 'W', input),
    kvlError: value('电压闭合误差', 'V', '残差绝对值'),
    kclError: value('电流闭合误差', 'A', '残差绝对值'),
    balanceError: value('功率平衡残差', 'W', '输入减输出及各项损耗'),
  }
  if (!dc)
    Object.assign(result, {
      frequency: value('电源频率', 'Hz', '定频正弦电源'),
      phaseVoltage: value('相电压', 'V', tx ? '供电绕组有效值' : rms),
      pf: value('功率因数', '1', '有功除以视在功率'),
      phi: value('功率因数角 φ', '°', '电压角减电流角'),
      reactive: value('无功功率', 'var', '正值吸收，负值送出'),
      apparent: value('视在功率', 'VA', '输入复功率的模'),
    })
  if (!tx)
    Object.assign(result, {
      load: value('轴转矩', 'N·m', '由轴端向负载输出为正'),
      speed: value('转速', 'r/min', '沿当前电动方向为正'),
      torque: value('电磁转矩', 'N·m', '沿当前电动方向为正'),
      shaftPower: value('轴输出', 'W', '向机械负载输出为正'),
      convertedPower: value('转换功率', 'W', '电能转机械能为正'),
      rotLoss: heat('旋转损耗'),
      totalInput: value('总输入', 'W', '含独立励磁电源'),
      efficiency: value('效率', '1', '轴输出除以总输入'),
    })
  if (dc || sync)
    Object.assign(result, {
      field: value('励磁电流', 'A', '从 F1 流向 F2'),
      fieldVoltage: value('励磁电压', 'V', 'F1 对 F2'),
      fieldCopper: heat('励磁铜损'),
      emf: value(dc ? '反电动势' : '内电势', 'V', dc ? '与电源相抵' : '沿 q 轴的有效值'),
    })
  if (sync || kind === 'im')
    Object.assign(result, {
      lineCurrent: value('定子线电流', 'A', '电源线流向设备，有效值'),
      syncSpeed: value('同步转速', 'r/min', '按当前相序的旋转方向取正'),
      statorCopper: heat('定子铜损'),
    })
  if (dc)
    Object.assign(result, {
      supplyCurrent: value('主电源电流', 'A', '主电源流出为正，并励时包含励磁电流'),
      resistiveDrop: value('电枢电阻压降', 'V', '沿电流方向'),
      brushDrop: value('刷对压降', 'V', '沿电流方向，两刷合计'),
      armatureCopper: heat('电枢铜损'),
      brushLoss: heat('电刷损耗'),
    })
  if (sync)
    Object.assign(result, {
      delta: value('功角 δ', '°', '端电压角减内电势角'),
      id: value('直轴电流', 'A', '沿 d 轴为正，有符号有效值'),
      iq: value('交轴电流', 'A', '沿 q 轴为正，有符号有效值'),
    })
  if (kind === 'im')
    Object.assign(result, {
      slip: value('转差率', '1', '同步转速与转速之差除以同步转速'),
      rotorFrequency: value('转子电流频率', 'Hz', '转子回路实际频率'),
      gapPower: value('气隙功率', 'W', '由定子向转子传递为正'),
      rotorCopper: heat('转子铜损'),
      rotorResistance: value('转子等效电阻', 'Ω', '折算至定子侧'),
      rcvt: value('机械转换电阻', 'Ω', '功率等值，不可外接'),
    })
  if (tx || kind === 'im') result.ironLoss = heat('铁损')
  if (tx)
    Object.assign(result, {
      ratio: value('匝数比', '1', '一次绕组匝数除以二次绕组匝数'),
      r1Ref: value('一次电阻 R₁', 'Ω', '供电侧实际电阻'),
      x1Ref: value('一次漏抗 X₁', 'Ω', '供电侧当前频率'),
      r2Ref: value('折算电阻 R₂′', 'Ω', '折至供电侧'),
      x2Ref: value('折算漏抗 X₂′', 'Ω', '按当前频率折至供电侧'),
      rfeRef: value('并联电阻 Rfe', 'Ω', '铁损支路折至供电侧'),
      xmRef: value('并联电抗 Xm', 'Ω', '励磁支路按当前频率折至供电侧'),
      primaryCopper: heat('一次铜损'),
      secondaryCopper: heat('二次铜损'),
      secondaryVoltage: value('实际二次电压', 'V', '同名端对非同名端，有效值'),
      secondaryCurrent: value('实际二次电流', 'A', '由二次侧向负载为正，有效值'),
      outputPower: value('负载有功', 'W', '流向负载为正'),
      outputReactive: value('负载无功', 'var', '流向负载为正'),
      branchVoltage: value('励磁支路电压', 'V', '折至供电侧，有效值'),
      referralError: value('折算复功率误差', 'VA', '折算前后复功率之差的模'),
      ironCurrent: value('铁损电流', 'A', '与励磁支路电压同相'),
      magnetizingCurrent: value('励磁电流', 'A', '滞后励磁支路电压 90°'),
      estimatedRfe: value('反算铁损电阻', 'Ω', '并联等值，折至供电侧'),
      estimatedXm: value('反算励磁电抗', 'Ω', '并联等值，折至供电侧'),
    })
  return result
}
