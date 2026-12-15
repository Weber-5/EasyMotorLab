/** Drawing coordinates in mm and mechanical degrees. +x is zero, CCW seen from +z. */
import type { SectionKind } from '../domain/types'
export type Geometry = Record<string, number>

const frame = {
  shaftR: 12,
  rotorR: 71,
  boreR: 72,
  outerR: 110,
  stack: 120,
  poles: 4,
  slots: 36,
  slotHalf: 2.5,
  slotEndR: 94,
}
const pole = { neckHalf: 10, shoeHalf: 32.5, coilHalf: 27.5 }
const defaults: Record<SectionKind, Geometry> = {
  dc: { ...frame, ...pole, slots: 24, slotEndR: 55, yokeR: 98, stemR: 80, coilInnerR: 82, coilOuterR: 96 },
  im: { ...frame, rotorSlots: 28, rotorSlotR: 56, rotorSlotHalf: 2.5 },
  sm: { ...frame, ...pole, yokeR: 32, stemR: 62, coilInnerR: 34, coilOuterR: 60 },
  round: { ...frame, poles: 2, rotorSlots: 12, rotorSlotR: 44, rotorSlotHalf: 5 },
  transformer: {
    centerWidth: 40,
    returnWidth: 20,
    yokeHeight: 20,
    windowWidth: 32,
    windowHeight: 96,
    lvWidth: 12,
    hvWidth: 12,
    insulation: 3,
    coreGap: 2,
    coilHeight: 80,
    stack: 55,
  },
}

export function defaultGeometry(kind: SectionKind): Geometry {
  return { ...defaults[kind] }
}

/** One-based, single-layer, full-pitch, three-phase winding. */
export function phaseBelt(slot: number, slots: number, poles: number) {
  const q = slots / (3 * poles)
  if (
    ![slot, slots, poles, q].every(Number.isSafeInteger) ||
    poles < 2 ||
    poles % 2 ||
    q < 1 ||
    slot < 1 ||
    slot > slots
  ) {
    throw new RangeError('槽号必须从 1 起，极数须为正偶数，每极每相槽数须为正整数。')
  }
  const band = Math.floor((slot - 1) / q)
  const phase = (['A', 'C', 'B'] as const)[band % 3]!
  const sign: 1 | -1 = band % 2 ? -1 : 1
  return { phase, sign }
}
