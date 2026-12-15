import type { Snapshot } from '../domain/types'
import type { Desk } from '../domain/workspace'
import type { SamplePath } from './sampling'
import { canonical } from '../domain/identity'

export const defaultScan = { startDeg: 0, endDeg: 30, stepDeg: 5, includeEnd: true }

export function matchesFieldPlan(snapshot: Snapshot, state: Record<string, unknown>) {
  if (!state.scanning) return snapshot.analysis === 'field'
  return snapshot.analysis === 'scan' && canonical(snapshot.scan) === canonical(state.scan ?? defaultScan)
}

export interface FieldSelection {
  path?: SamplePath
  frame?: number
  point?: number
}
const lastField = (d: Desk) => {
  for (let i = d.runs.length - 1; i >= 0; i--) {
    if (d.runs[i].snapshot.analysis !== 'steady') return d.runs[i]
  }
}

/** The last run owns the live sampling state until its successor starts.
 * Replaying a historical run gets an independent, ephemeral observation view. */
export function fieldSelection(d: Desk, id: string): FieldSelection {
  if (d.reviewRunId === id && d.reviewField) return d.reviewField
  if (d.archivedPaths?.[id]) return d.archivedPaths[id]
  return lastField(d)?.id === id ? d.states.field : {}
}

export function archiveField(d: Desk) {
  const run = lastField(d)
  if (!run) return
  const { frame, point, path } = d.states.field
  d.archivedPaths ??= {}
  d.archivedPaths[run.id] = JSON.parse(JSON.stringify({ frame, point, path }))
}
