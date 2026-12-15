/** Factor and offset relative to the base quantity of each conversion group.
 * Electrical frequency and mechanical speed share an angular unit but are
 * not interchangeable without the device's pole count. */
const units: Record<string, Record<string, [number, number?]>> = {
  mm: { mm: [1e-3], m: [1] },
  'mm²': { 'mm²': [1e-6], 'm²': [1] },
  '°C': { '°C': [1, 273.15], K: [1] },
  'r/min': { 'r/min': [Math.PI / 30], 'rad/s': [1] },
  Hz: { Hz: [2 * Math.PI], 'rad/s': [1] },
  '°': { '°': [Math.PI / 180], rad: [1] },
  V: { V: [1], kV: [1e3] },
  A: { A: [1], mA: [1e-3] },
  W: { W: [1], kW: [1e3] },
  Ω: { Ω: [1], mΩ: [1e-3], kΩ: [1e3] },
}
export const unitOptions = (base: string) => (units[base] ? Object.keys(units[base]) : [base])

export function convert(value: number, source: string, target: string) {
  if (!Number.isFinite(value)) throw new Error('数值无效')
  if (source === target) return value
  const group = Object.values(units).find((g) => Object.hasOwn(g, source) && Object.hasOwn(g, target))
  if (!group) throw new Error('量纲不兼容：' + source + ' → ' + target)
  const [from, add = 0] = group[source],
    [to, subtract = 0] = group[target]
  // Move the exponent through the decimal representation for SI prefixes.
  // A binary multiplication like 1150 * .001 can otherwise change the very
  // last bit of a committed 1.15 A value and invalidate its observation.
  const scale = Math.log10(from / to)
  const [mantissa, power = '0'] = String(value).split('e')
  const answer =
    !add && !subtract && Number.isInteger(scale)
      ? Number(mantissa + 'e' + (Number(power) + scale))
      : (value * from + add - subtract) / to
  if (!Number.isFinite(answer)) throw new Error('数值超出允许范围')
  // Cancel floating point round-off at exact integral inputs (293.15 K etc.).
  const nearest = Math.round(answer)
  return Math.abs(answer - nearest) <= 4 * Number.EPSILON * Math.abs(answer) ? nearest : answer
}

/** Accept decimal/scientific literals and a single optional π suffix. */
export function numeric(raw: string | number) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : undefined
  const match = raw
    .trim()
    .match(/^([+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(π|pi)?$/i)
  if (!match) return undefined
  const result = Number(match[1].replaceAll(',', '')) * (match[2] ? Math.PI : 1)
  return Number.isFinite(result) ? result : undefined
}
export function renderNumber(value: number, unit: string, displayUnit = unit) {
  if (unit === displayUnit) return String(value)
  return String(Number(convert(value, unit, displayUnit).toPrecision(15)))
}
