import type { Params } from '../domain/types'

/** Motor reactances are specified at baseFrequency. The steady solver scales
 * them linearly with the supplied frequency before applying jX to a current. */
export function operatingReactance(params: Params, key: string): number | undefined {
  if (!['xd', 'xq', 'xs', 'x1', 'x2', 'xm'].includes(key)) return
  const base = params.baseFrequency
  const hz = params.frequency
  const value = params[key]
  if (typeof base !== 'number' || base <= 0 || !Number.isFinite(base)) return
  if (typeof hz !== 'number' || hz <= 0 || typeof value !== 'number' || value < 0) return
  const actual = value * (hz / base)
  return Number.isFinite(actual) ? actual : undefined
}
