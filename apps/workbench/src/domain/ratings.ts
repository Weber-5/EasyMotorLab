import type { Family } from './types'
type RatingDefinition = { label: string; unit: string }

/** Ratings describe the nameplate. Measurements keep their own quantity
 * definitions. Pass the supply side only when displaying active meter bases. */
export function ratingDefinitions(
  family: Family,
  supply?: string | number,
): Record<string, RatingDefinition> {
  const frequency = { label: '额定频率', unit: 'Hz' }
  if (family === 'tx') {
    const lvVoltage = { label: '低压侧额定电压', unit: 'V' }
    const lvCurrent = { label: '低压侧额定电流', unit: 'A' }
    return {
      frequency,
      power: { label: '额定容量', unit: 'VA' },
      voltage: supply === 'lv' ? lvVoltage : { label: '高压侧额定电压', unit: 'V' },
      current: supply === 'lv' ? lvCurrent : { label: '高压侧额定电流', unit: 'A' },
      lvVoltage,
      lvCurrent,
    }
  }
  const dc = family === 'dc'
  const current = { label: dc ? '额定电枢电流' : '额定线电流', unit: 'A' }
  return {
    voltage: { label: dc ? '额定电枢电压' : '额定线电压', unit: 'V' },
    current,
    power: { label: '额定轴功率', unit: 'W' },
    load: { label: '额定轴转矩', unit: 'N·m' },
    speed: { label: '额定转速', unit: 'r/min' },
    ...(dc ? {} : { frequency, lineCurrent: current }),
    ...(family === 'im'
      ? {}
      : {
          field: { label: '额定励磁电流', unit: 'A' },
          fieldVoltage: { label: '额定励磁电压', unit: 'V' },
        }),
  }
}
